const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const {
    TICK_MS,
    DINO_META,
    DINO_ORDER,
    getConfig,
    updateConfig,
    resetConfig,
    rollForecast,
    createFreshRace,
    advanceTick,
    queueCheer,
    queueBoo,
    pushFeed,
} = require('./raceEngine');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const CHEER_COOLDOWN_MS = 3500;
const BOO_COOLDOWN_MS = 5000;

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/host', (req, res) => res.sendFile(path.join(__dirname, 'host.html')));
app.get('/api/health', (req, res) => res.json({ ok: true }));

let race = createFreshRace();
let tickInterval = null;
let countdownInterval = null;
let forecastTimeout = null;

function dinoRosterPayload() {
    return DINO_ORDER.map((id) => ({ id, ...DINO_META[id] }));
}

function serializeRace() {
    return {
        phase: race.phase,
        countdown: race.countdown,
        trackLength: race.trackLength,
        weather: race.weather,
        trackMode: race.trackMode,
        dinos: race.dinos.map((d) => ({
            id: d.id,
            name: d.name,
            emoji: d.emoji,
            personality: d.personality,
            position: Math.round(d.position * 10) / 10,
            finished: d.finished,
            status: d.status,
        })),
        feed: race.feed.slice(0, 15),
        commentary: race.commentary.slice(0, 10),
        results: race.results,
        playerCount: Object.keys(race.players).length,
        roster: Object.values(race.players).map((p) => ({ name: p.name, dinoId: p.dinoId })),
        meteorWarning: !!race.meteorWarningActive,
    };
}

function broadcast() {
    io.emit('state', serializeRace());
}

function broadcastConfig() {
    io.emit('configUpdate', getConfig());
}

function stopTimers() {
    if (tickInterval) clearInterval(tickInterval);
    if (countdownInterval) clearInterval(countdownInterval);
    if (forecastTimeout) clearTimeout(forecastTimeout);
    tickInterval = null;
    countdownInterval = null;
    forecastTimeout = null;
}

function startForecastPhase() {
    stopTimers();
    const { weather, trackMode } = rollForecast();
    race.phase = 'forecast';
    race.weather = weather;
    race.trackMode = trackMode;
    race.trackLength = trackMode.length;
    pushFeed(race, `${weather.emoji} 오늘의 날씨: ${weather.label}! ${weather.desc}`);
    pushFeed(race, `${trackMode.emoji} 오늘의 트랙: ${trackMode.label}! (약 ${trackMode.targetSeconds}초 예상)`);
    broadcast();

    forecastTimeout = setTimeout(() => {
        startBettingPhase();
    }, 5000);
}

function startBettingPhase() {
    stopTimers();
    race.phase = 'betting';
    race.countdown = 5;
    pushFeed(race, '🏁 베팅 마감까지 카운트다운을 시작합니다!');
    broadcast();

    countdownInterval = setInterval(() => {
        race.countdown -= 1;
        broadcast();
        if (race.countdown <= 0) {
            clearInterval(countdownInterval);
            countdownInterval = null;
            startRacePhase();
        }
    }, 1000);
}

function startRacePhase() {
    stopTimers();
    const keepPlayers = race.players;
    const { trackLength, weather, trackMode } = race;
    race = createFreshRace({ trackLength, weather, trackMode });
    race.players = keepPlayers;
    race.phase = 'racing';
    pushFeed(race, '🚦 출발!!');
    broadcast();

    tickInterval = setInterval(() => {
        if (race.phase !== 'racing') {
            clearInterval(tickInterval);
            tickInterval = null;
            return;
        }
        advanceTick(race);
        broadcast();
        if (race.phase === 'finished') {
            clearInterval(tickInterval);
            tickInterval = null;
        }
    }, TICK_MS);
}

function resetToLobby() {
    stopTimers();
    const keepPlayers = {};
    for (const [sid, p] of Object.entries(race.players)) {
        keepPlayers[sid] = { ...p, dinoId: null, lastCheerAt: 0, lastBooAt: 0 };
    }
    race = createFreshRace();
    race.players = keepPlayers;
    broadcast();
}

io.on('connection', (socket) => {
    socket.emit('dinoRoster', dinoRosterPayload());
    socket.emit('state', serializeRace());
    socket.emit('configUpdate', getConfig());

    socket.on('join', ({ name }, callback) => {
        const cleanName = String(name || '').trim().slice(0, 12) || `손님${Math.floor(Math.random() * 1000)}`;
        race.players[socket.id] = { name: cleanName, dinoId: null, lastCheerAt: 0, lastBooAt: 0 };
        pushFeed(race, `👋 ${cleanName}님이 입장했습니다.`);
        broadcast();
        if (typeof callback === 'function') callback({ ok: true, name: cleanName });
    });

    socket.on('chooseDino', ({ dinoId }, callback) => {
        const ack = (result) => { if (typeof callback === 'function') callback(result); };
        const player = race.players[socket.id];
        if (!player) return ack({ ok: false, reason: 'not_joined' });
        if (race.phase !== 'lobby' && race.phase !== 'forecast' && race.phase !== 'betting') return ack({ ok: false, reason: 'wrong_phase' });
        const validDino = race.dinos.find((d) => d.id === dinoId);
        if (!validDino) return ack({ ok: false, reason: 'invalid_dino' });

        const takenBy = Object.values(race.players).find((p) => p.dinoId === dinoId && p !== player);
        if (takenBy) return ack({ ok: false, reason: 'dino_taken', takenByName: takenBy.name });

        player.dinoId = dinoId;
        pushFeed(race, `🎯 ${player.name}님이 ${validDino.emoji} ${validDino.name}에게 배팅했습니다!`);
        broadcast();
        ack({ ok: true, dinoId });
    });

    socket.on('cheer', () => {
        const player = race.players[socket.id];
        if (!player || !player.dinoId || race.phase !== 'racing') return;
        const now = Date.now();
        if (now - player.lastCheerAt < CHEER_COOLDOWN_MS) return;
        player.lastCheerAt = now;
        queueCheer(race, player.dinoId, player.name);
        broadcast();
    });

    socket.on('boo', ({ targetDinoId }) => {
        const player = race.players[socket.id];
        if (!player || race.phase !== 'racing') return;
        if (targetDinoId === player.dinoId) return;
        const now = Date.now();
        if (now - player.lastBooAt < BOO_COOLDOWN_MS) return;
        const validDino = race.dinos.find((d) => d.id === targetDinoId);
        if (!validDino) return;
        player.lastBooAt = now;
        queueBoo(race, targetDinoId, player.name);
        broadcast();
    });

    socket.on('hostStartBetting', () => {
        if (race.phase === 'lobby' || race.phase === 'finished') startForecastPhase();
    });
    socket.on('hostReset', () => {
        resetToLobby();
    });

    // --- 호스트 전용: 설정(스탯) 조정 ---
    // 진행중인 라운드 도중 스탯이 바뀌면 혼란스러우니, 대기/종료 상태일 때만 허용
    socket.on('hostGetConfig', (callback) => {
        if (typeof callback === 'function') callback(getConfig());
    });

    socket.on('hostUpdateConfig', (partial, callback) => {
        const ack = (result) => { if (typeof callback === 'function') callback(result); };
        if (race.phase === 'racing' || race.phase === 'betting') {
            return ack({ ok: false, reason: 'race_in_progress' });
        }
        const newConfig = updateConfig(partial);
        broadcastConfig();
        ack({ ok: true, config: newConfig });
    });

    socket.on('hostResetConfig', (callback) => {
        const ack = (result) => { if (typeof callback === 'function') callback(result); };
        if (race.phase === 'racing' || race.phase === 'betting') {
            return ack({ ok: false, reason: 'race_in_progress' });
        }
        const newConfig = resetConfig();
        broadcastConfig();
        ack({ ok: true, config: newConfig });
    });

    socket.on('disconnect', () => {
        const player = race.players[socket.id];
        if (player) {
            delete race.players[socket.id];
            broadcast();
        }
    });
});

server.listen(PORT, () => {
    console.log(`[Dino Derby] 서버 구동중 - port ${PORT}`);
});
