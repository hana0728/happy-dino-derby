// ==========================================================
// 🦖 Dino Derby - 레이스 시뮬레이션 엔진 (설정 가능 버전)
// 서버가 모든 위치/이벤트/승패를 계산 (클라이언트는 화면만 그림)
// ==========================================================

const TICK_MS = 350;

// 공룡의 이름/이모지/설명(성격 텍스트)은 고정, 수치(속도 등)는 CONFIG에서 관리
const DINO_META = {
    brachio: { name: '브라키오', emoji: '🦕', personality: ['느림', '체력 최고', '넘어져도 다시 일어남'] },
    trex: { name: '티라노', emoji: '🦖', personality: ['직선 속도 최상급', '장애물 회피 낮음', '멘탈이 약해 야유에 잘 패닉함'] },
    raptor: { name: '랩터', emoji: '🦴', personality: ['엄청 빠름', '자주 미끄러짐'] },
    spino: { name: '스피노', emoji: '🐊', personality: ['물 웅덩이 나오면 버프', '평지에서는 평범'] },
};

const DINO_ORDER = ['brachio', 'trex', 'raptor', 'spino'];

// 🌤️ 날씨 시스템: 성격 기반 유불리 조합
const WEATHER_TYPES = [
    { id: 'clear', label: '맑음', emoji: '☀️', buffId: 'trex', debuffId: 'spino',
      desc: '쨍쨍한 날 - 🦖 티라노에게 유리, 🐊 스피노에게 불리' },
    { id: 'rain', label: '비', emoji: '🌧️', buffId: 'spino', debuffId: 'raptor',
      desc: '물 만난 물고기 - 🐊 스피노에게 유리, 🦴 랩터에게 불리' },
    { id: 'cloudy', label: '흐림', emoji: '☁️', buffId: 'raptor', debuffId: 'brachio',
      desc: '사냥하기 좋은 날 - 🦴 랩터에게 유리, 🦕 브라키오에게 불리' },
    { id: 'snow', label: '눈', emoji: '❄️', buffId: null, debuffId: 'all',
      desc: '다들 추위에 덜덜... 전원 컨디션 저하' },
];
const WEATHER_BUFF_MULT = 1.25;
const WEATHER_DEBUFF_MULT = 0.75;
const WEATHER_ALL_DEBUFF_MULT = 0.85;

function rollWeather() {
    return WEATHER_TYPES[Math.floor(Math.random() * WEATHER_TYPES.length)];
}

// 🏁 트랙 모드: 단거리(약 20초) / 장거리(약 40초) - 호스트가 설정한 기본 트랙길이를 기준으로 비례 산출
function getTrackModes() {
    const shortLen = CONFIG.trackLength;
    const longLen = Math.round(CONFIG.trackLength * 1.9);
    return [
        { id: 'short', label: '단거리 스프린트', emoji: '🏃', length: shortLen, targetSeconds: 20 },
        { id: 'long', label: '장거리 마라톤', emoji: '🏇', length: longLen, targetSeconds: 40 },
    ];
}

function rollTrackMode() {
    const modes = getTrackModes();
    return modes[Math.floor(Math.random() * modes.length)];
}

function rollForecast() {
    return { weather: rollWeather(), trackMode: rollTrackMode() };
}

// 실시간으로 호스트가 조정 가능한 기본값
function getDefaultConfig() {
    return {
        trackLength: 199,
        dinoStats: {
            brachio: { baseSpeed: 2.662, variance: 0.6, fallRecovery: true },
            trex: { baseSpeed: 2.842, variance: 0.5, volcanoPanic: true, booPanicChance: 0.65 }, // 평시엔 평범한 속도, 야유 맞으면 65% 패닉으로 크게 약해짐
            raptor: { baseSpeed: 3.285, variance: 1.0, slipChance: 0.20 },
            spino: { baseSpeed: 2.548, variance: 0.6, waterBuff: true },
        },
        globalEventChance: { volcano: 0.07, waterhole: 0.055, dinopoop: 0.055 }, // 각각 턴당 발생 확률 (독립 구간) - 장기 레이스에서 특정 공룡에게 계속 중첩되지 않도록 저빈도로 조정
        cheerBoost: 5,
        booDefaultSlipChance: 0.20, // 특별 패닉 성향이 없는 공룡에게 야유했을 때 미끄러짐 확률
        meteor: {
            minTick: 15,
            warningChance: 0.05, // 턴당 "불길한 전조" 발생 확률
            realGivenWarningChance: 0.35, // 전조가떴을때 그게 진짜 운석일 확률 (나머지는 페이크)
        },
    };
}

function cloneConfig(cfg) {
    return JSON.parse(JSON.stringify(cfg));
}

// 서버 전역에서 관리하는 현재 설정 (호스트가 조정 가능)
let CONFIG = getDefaultConfig();

function getConfig() {
    return cloneConfig(CONFIG);
}

function resetConfig() {
    CONFIG = getDefaultConfig();
    return getConfig();
}

function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
}

// partial: { trackLength, dinoStats: { trex: { baseSpeed: ... } }, globalEventChance: {...}, cheerBoost, booDefaultSlipChance, meteor: {...} }
function updateConfig(partial) {
    if (!partial || typeof partial !== 'object') return getConfig();

    if (typeof partial.trackLength === 'number' && partial.trackLength >= 50 && partial.trackLength <= 1000) {
        CONFIG.trackLength = partial.trackLength;
    }
    if (partial.dinoStats) {
        for (const id of DINO_ORDER) {
            const incoming = partial.dinoStats[id];
            if (!incoming) continue;
            const target = CONFIG.dinoStats[id];
            if (typeof incoming.baseSpeed === 'number') target.baseSpeed = clamp(incoming.baseSpeed, 0.5, 30);
            if (typeof incoming.variance === 'number') target.variance = clamp(incoming.variance, 0, 10);
            if (typeof incoming.slipChance === 'number') target.slipChance = clamp(incoming.slipChance, 0, 1);
            if (typeof incoming.booPanicChance === 'number') target.booPanicChance = clamp(incoming.booPanicChance, 0, 1);
        }
    }
    if (partial.globalEventChance) {
        const g = partial.globalEventChance;
        if (typeof g.volcano === 'number') CONFIG.globalEventChance.volcano = clamp(g.volcano, 0, 1);
        if (typeof g.waterhole === 'number') CONFIG.globalEventChance.waterhole = clamp(g.waterhole, 0, 1);
        if (typeof g.dinopoop === 'number') CONFIG.globalEventChance.dinopoop = clamp(g.dinopoop, 0, 1);
    }
    if (typeof partial.cheerBoost === 'number') CONFIG.cheerBoost = clamp(partial.cheerBoost, 0, 50);
    if (typeof partial.booDefaultSlipChance === 'number') CONFIG.booDefaultSlipChance = clamp(partial.booDefaultSlipChance, 0, 1);
    if (partial.meteor) {
        const m = partial.meteor;
        if (typeof m.minTick === 'number') CONFIG.meteor.minTick = clamp(m.minTick, 0, 500);
        if (typeof m.warningChance === 'number') CONFIG.meteor.warningChance = clamp(m.warningChance, 0, 1);
        if (typeof m.realGivenWarningChance === 'number') CONFIG.meteor.realGivenWarningChance = clamp(m.realGivenWarningChance, 0, 1);
    }
    return getConfig();
}

function createFreshRace(overrides = {}) {
    const cfg = CONFIG; // 라운드 시작 시점의 설정을 스냅샷처럼 사용
    return {
        phase: 'lobby',
        countdown: 0,
        tick: 0,
        meteorUsed: false,
        trackLength: overrides.trackLength || cfg.trackLength,
        weather: overrides.weather || null,
        trackMode: overrides.trackMode || null,
        dinos: DINO_ORDER.map((id) => ({
            id,
            name: DINO_META[id].name,
            emoji: DINO_META[id].emoji,
            personality: DINO_META[id].personality,
            ...cfg.dinoStats[id],
            position: 0,
            finished: false,
            finishTick: null,
            status: null,
        })),
        players: {},
        feed: [],
        commentary: [],
        results: null,
        pendingBoosts: {},
        pendingSlips: {},
        meteorWarningActive: false,
    };
}

function pushFeed(race, text) {
    race.feed.unshift({ text, t: Date.now() });
    race.feed = race.feed.slice(0, 30);
}

function pushCommentary(race, text) {
    race.commentary.unshift({ text, t: Date.now() });
    race.commentary = race.commentary.slice(0, 20);
}

function queueCheer(race, dinoId, playerName) {
    const boost = CONFIG.cheerBoost;
    race.pendingBoosts[dinoId] = (race.pendingBoosts[dinoId] || 0) + boost;
    pushFeed(race, `📣 ${playerName}님이 응원합니다! "뛰어!!" ➡️ +${boost}m`);
}

function queueBoo(race, dinoId, playerName) {
    race.pendingSlips[dinoId] = true;
    pushFeed(race, `😈 ${playerName}님이 야유합니다. "넘어져라!!"`);
}

const randRange = (min, max) => min + Math.random() * (max - min);

function advanceTick(race) {
    race.tick += 1;
    race.meteorWarningActive = false;
    const activeDinos = race.dinos.filter((d) => !d.finished);
    if (activeDinos.length === 0) return;

    const meteorCfg = CONFIG.meteor;

    // --- 운석 전조 & 대폭발(레전드 이벤트, 페이크 포함) ---
    if (!race.meteorUsed && race.tick > meteorCfg.minTick && Math.random() < meteorCfg.warningChance) {
        race.meteorWarningActive = true; // 클라이언트에 "불길한 전조" 연출 트리거
        const isReal = Math.random() < meteorCfg.realGivenWarningChance;

        if (isReal) {
            race.meteorUsed = true;
            race.dinos.forEach((d) => { d.status = 'stunned'; });
            pushFeed(race, '☄️☄️☄️☄️☄️ 운석 낙하!! 전원 기절...');
            pushCommentary(race, '🎙️ "이, 이럴 수가! 하늘에서 운석이 떨어졌습니다?! 전원 기절! 알에서 다시 시작합니다!!"');
            race.dinos.forEach((d) => { d.position = 0; });
            race.meteorWasFake = false;
            return;
        } else {
            pushFeed(race, '☄️ ...불길한 그림자가 지나갔지만, 다행히 아무 일도 일어나지 않았습니다 (휴)');
            pushCommentary(race, '🎙️ "어어?! 하늘이 어두워졌... 다행히 아무 일도 없네요. 다들 놀라셨죠?"');
            race.meteorWasFake = true;
        }
    }

    let biggestMoveDinoId = null;
    let biggestMoveAmount = -Infinity;
    let tickEventText = null;

    const g = CONFIG.globalEventChance;
    const globalEventRoll = Math.random();
    let globalEvent = null;
    const t1 = g.volcano;
    const t2 = t1 + g.waterhole;
    const t3 = t2 + g.dinopoop;
    if (globalEventRoll < t1) globalEvent = 'volcano';
    else if (globalEventRoll < t2) globalEvent = 'waterhole';
    else if (globalEventRoll < t3) globalEvent = 'dinopoop';

    if (globalEvent === 'volcano') {
        pushFeed(race, '🌋 화산 분화!');
    } else if (globalEvent === 'waterhole') {
        pushFeed(race, '💧 물웅덩이 등장!');
    } else if (globalEvent === 'dinopoop') {
        pushFeed(race, '💩 트랙 위에 수상한 물체 발견...');
    }

    for (const d of race.dinos) {
        if (d.finished) continue;
        d.status = null;

        let move = d.baseSpeed + randRange(-d.variance, d.variance);

        // 🌤️ 날씨 유불리 적용 (베이스 페이스에 곱연산으로 반영)
        if (race.weather) {
            if (race.weather.buffId === d.id) {
                move *= WEATHER_BUFF_MULT;
            } else if (race.weather.debuffId === d.id) {
                move *= WEATHER_DEBUFF_MULT;
            } else if (race.weather.debuffId === 'all') {
                move *= WEATHER_ALL_DEBUFF_MULT;
            }
        }

        if (d.slipChance && Math.random() < d.slipChance) {
            move *= 0.2;
            d.status = 'slip';
            pushCommentary(race, `🎙️ "${d.emoji} ${d.name}, 또 미끄러졌습니다! 특기가 실기가 되는 순간!"`);
        }

        if (globalEvent === 'volcano') {
            if (d.volcanoPanic) {
                move -= randRange(2.5, 4);
                d.status = 'panic';
                tickEventText = `${d.emoji} ${d.name} : 패닉으로 크게 지체 (화산이 무서워요 ㅠㅠ)`;
            } else {
                const dodge = Math.random() < 0.55;
                if (dodge) {
                    tickEventText = tickEventText || `${d.emoji} ${d.name} : 회피 성공`;
                } else {
                    move -= randRange(1, 2.2);
                    d.status = 'slip';
                    tickEventText = tickEventText || `${d.emoji} ${d.name} : 화산 파편에 맞아 지체`;
                }
            }
        } else if (globalEvent === 'waterhole') {
            if (d.waterBuff) {
                move += randRange(2, 3.5);
                d.status = 'buff';
                tickEventText = `${d.emoji} ${d.name} : 물 만난 물고기! 대폭 가속 (+버프)`;
            }
        } else if (globalEvent === 'dinopoop') {
            if (d.id === 'raptor' && Math.random() < 0.6) {
                move -= randRange(1.5, 3);
                d.status = 'slip';
                tickEventText = `${d.emoji} ${d.name} : 그것을 밟고 미끄러짐... (코를 막는다)`;
            }
        }

        if (race.pendingBoosts[d.id]) {
            move += race.pendingBoosts[d.id];
            delete race.pendingBoosts[d.id];
        }

        // 관중 야유: 공룡별 패닉/슬립 확률 다르게 적용 (티라노는 멘탈이 약해서 훨씬 잘 걸림)
        if (race.pendingSlips[d.id]) {
            delete race.pendingSlips[d.id];
            const chance = typeof d.booPanicChance === 'number' ? d.booPanicChance : CONFIG.booDefaultSlipChance;
            if (Math.random() < chance) {
                move = Math.min(move, 0.3);
                d.status = 'slip';
                if (d.id === 'trex') {
                    pushCommentary(race, `🎙️ "${d.emoji} ${d.name}, 야유에 완전히 패닉! 멘탈이 와르르 무너집니다!"`);
                }
            }
        }

        if (d.fallRecovery && d._wasSlipped) {
            move += 1.2;
        }
        d._wasSlipped = d.status === 'slip';

        move = Math.max(move, 0);
        d.position = Math.min(race.trackLength, d.position + move);

        if (move > biggestMoveAmount) {
            biggestMoveAmount = move;
            biggestMoveDinoId = d.id;
        }

        if (d.position >= race.trackLength && !d.finished) {
            d.finished = true;
            d.finishTick = race.tick;
        }
    }

    if (tickEventText) pushFeed(race, tickEventText);

    generateCommentary(race, { globalEvent, biggestMoveDinoId });

    const finishedDinos = race.dinos.filter((d) => d.finished).sort((a, b) => a.finishTick - b.finishTick);
    if (finishedDinos.length > 0 && !race.results) {
        race.phase = 'finished';
        race.results = race.dinos
            .slice()
            .sort((a, b) => {
                if (a.finished && b.finished) return a.finishTick - b.finishTick;
                if (a.finished) return -1;
                if (b.finished) return 1;
                return b.position - a.position;
            })
            .map((d) => ({ id: d.id, name: d.name, emoji: d.emoji, position: Math.round(d.position) }));
        pushCommentary(race, `🎙️ "결승선 통과! 우승은 바로... ${finishedDinos[0].emoji} ${finishedDinos[0].name}입니다!! 축하합니다!!"`);
        pushFeed(race, `🏆 ${finishedDinos[0].emoji} ${finishedDinos[0].name} 우승!`);
    }
}

function generateCommentary(race, { globalEvent, biggestMoveDinoId }) {
    const sorted = race.dinos.slice().sort((a, b) => b.position - a.position);
    const leader = sorted[0];
    const second = sorted[1];
    const gap = leader.position - second.position;

    const pools = [];

    if (globalEvent === 'volcano') pools.push(`🎙️ "화산이 터졌습니다! 트랙 위가 아수라장이 되었어요!"`);
    if (globalEvent === 'waterhole') pools.push(`🎙️ "오, 물웅덩이가 나타났습니다! 누군가에게는 기회입니다!"`);

    if (leader.position >= race.trackLength * 0.85) {
        pools.push(`🎙️ "${leader.emoji} ${leader.name}! 마지막 스퍼트! 이건 기적입니까?!"`);
        pools.push(`🎙️ "결승선이 코앞입니다! ${leader.emoji} ${leader.name}, 이대로 골인하나요?!"`);
    } else if (gap < race.trackLength * 0.03) {
        pools.push(`🎙️ "이거 완전 초박빙입니다! ${leader.emoji}와 ${second.emoji} 차이가 거의 없어요!"`);
    } else if (biggestMoveDinoId) {
        const d = race.dinos.find((x) => x.id === biggestMoveDinoId);
        if (d) pools.push(`🎙️ "${d.emoji} ${d.name}가 선두를 향해 무섭게 치고 나갑니다!"`);
    }

    pools.push(`🎙️ "${leader.emoji} ${leader.name}가 선두를 질주합니다! 나머지 셋은 묵묵히 뒤를 쫓고 있네요."`);
    pools.push(`🎙️ "레이스는 계속됩니다! 아직 아무도 모릅니다, 이 승부의 결말은!"`);

    if (Math.random() < 0.35 && pools.length > 0) {
        pushCommentary(race, pools[Math.floor(Math.random() * pools.length)]);
    }
}

module.exports = {
    TICK_MS,
    DINO_META,
    DINO_ORDER,
    WEATHER_TYPES,
    getConfig,
    updateConfig,
    resetConfig,
    getTrackModes,
    rollForecast,
    createFreshRace,
    advanceTick,
    queueCheer,
    queueBoo,
    pushFeed,
    pushCommentary,
};
