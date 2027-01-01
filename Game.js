import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { 
    getDatabase, ref, set, get, update, remove, onValue, push, onDisconnect, serverTimestamp, runTransaction 
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

// ============================================================================
// 1. KONFIGURASI FIREBASE
// ============================================================================
const firebaseConfig = {
    apiKey: "AIzaSyCsbvl-VTTJtAwkgK55Dskya5D2SGJW1ic",
    authDomain: "neumoon.firebaseapp.com",
    databaseURL: "https://neumoon-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "neumoon",
    storageBucket: "neumoon.firebasestorage.app",
    messagingSenderId: "751367653144",
    appId: "1:751367653144:web:2263dd593e8f03ca72406d",
    measurementId: "G-8SY4T82J8P"
};

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

// ============================================================================
// 2. STATE GLOBAL & KONSTANTA GAME (ARENA 9x9)
// ============================================================================
const GRID_SIZE = 9;
const CENTER_GOAL = { r: 4, c: 4 };
const ZOMBIE_MATCH_DURATION_SEC = 60;
const ZOMBIE_SKILL_COOLDOWN_SEC = 20;
const ZOMBIE_INVIS_DURATION_MS = 10000;
const ZOMBIE_BLIND_DURATION_MS = 3000;
const ZOMBIE_DETECTOR_DURATION_MS = 3000;
const ZOMBIE_TORCH_COORDS = [
    { r: 0, c: 0 },
    { r: 0, c: GRID_SIZE - 1 },
    { r: GRID_SIZE - 1, c: 0 },
    { r: GRID_SIZE - 1, c: GRID_SIZE - 1 }
];

const SHOP_ITEMS = [
    { id: 'crown', name: 'Crown', icon: '👑', price: 10000, hueBySlot: [310, 360, 60, 180] },
    { id: 'diamond', name: 'Diamond', icon: '💎', price: 8000, hueBySlot: [160, 210, 270, 360] },
    { id: 'fire', name: 'Fire', icon: '🔥', price: 5000, hueBySlot: [310, 360, 110, 190] },
    { id: 'snow', name: 'Snow', icon: '❄️', price: 3000, hueBySlot: [150, 200, 270, 360] }
];

const DEFAULT_SLOT_COLORS = ['#ef4444', '#eab308', '#22c55e', '#3b82f6'];

const ZOMBIE_SHOP_SKILLS = [
    { id: 'invisibility', name: 'Invisibility', icon: '👻', roleLabel: 'Skill Human', desc: 'Tidak terlihat musuh 10 detik', price: 1000 },
    { id: 'immortal', name: 'Immortal', icon: '🛡️', roleLabel: 'Skill Human', desc: 'Menahan 1 infeksi zombie', price: 1000 },
    { id: 'blind', name: 'Blind', icon: '🌑', roleLabel: 'Skill Zombie', desc: 'Butakan semua Human (gelap & hanya "!") 3 detik', price: 1000 },
    { id: 'detector', name: 'Detector', icon: '📡', roleLabel: 'Skill Zombie', desc: 'Tampilkan semua Human (!) 3 detik', price: 1000 }
];

function formatCompactNumber(value) {
    const num = Number(value || 0);
    const abs = Math.abs(num);
    const formatUnit = (divisor, suffix) => {
        const scaled = num / divisor;
        const rounded = Math.round(scaled * 10) / 10;
        const clean = Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1).replace(/\.0$/, '');
        return `${clean}${suffix}`;
    };

    if (abs >= 1000000000) return formatUnit(1000000000, 'B');
    if (abs >= 1000000) return formatUnit(1000000, 'M');
    if (abs >= 1000) return formatUnit(1000, 'K');
    return `${Math.trunc(num)}`;
}

function formatPriceLabel(price) {
    return formatCompactNumber(price);
}

let activeShopSubTab = 'skin';

function syncShopSubTabVisual() {
    const pillEl = document.getElementById('shop-subtab-pill');
    const skinBtn = document.getElementById('shop-subtab-skin');
    const skillBtn = document.getElementById('shop-subtab-skill');

    if (pillEl) {
        const isSkill = activeShopSubTab === 'skill';
        pillEl.style.transform = isSkill ? 'translateX(100%)' : 'translateX(0%)';
        pillEl.className = `absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg transition-transform duration-200 ease-out pointer-events-none ${
            isSkill ? 'bg-rose-600' : 'bg-indigo-600'
        }`;
    }

    if (skinBtn && skillBtn) {
        if (activeShopSubTab === 'skin') {
            skinBtn.className = "relative z-10 py-1 text-center text-xs font-extrabold text-white transition-colors duration-200";
            skillBtn.className = "relative z-10 py-1 text-center text-xs font-extrabold text-slate-400 hover:text-white transition-colors duration-200";
        } else {
            skinBtn.className = "relative z-10 py-1 text-center text-xs font-extrabold text-slate-400 hover:text-white transition-colors duration-200";
            skillBtn.className = "relative z-10 py-1 text-center text-xs font-extrabold text-white transition-colors duration-200";
        }
    }
}

window.switchShopSubTab = (subTab) => {
    activeShopSubTab = subTab === 'skill' ? 'skill' : 'skin';
    const subtitleEl = document.getElementById('shop-subtitle');
    syncShopSubTabVisual();

    if (subtitleEl) {
        subtitleEl.textContent = activeShopSubTab === 'skin'
            ? "Gunakan koin kemenangan untuk membeli skin eksklusif."
            : `Beli skill Mode Zombie (1 skill = ${formatCompactNumber(1000)} Koin). Hanya tampil di room Mode Zombie.`;
    }

    renderShop();
};

const RELIC_CHANCE_BY_COUNT = { 1: 0.5, 2: 0.6, 3: 0.7, 4: 0.8 };
const RELIC_COIN_REWARD = 100;
let relicRadarRafId = null;
let isRelicMoveBusy = false;
const relicFloatingPopups = [];

const EMOJI_SFX_MAP = {
    '😫': 'sound/qq.mp3',
    '👋🏻': 'sound/bye.mp3',
    '👏🏻': 'sound/applaud.mp3',
    '😂': 'sound/laugh.mp3'
};

const EMOJI_COOLDOWN_MS = 5000;
let lastEmojiSentAt = 0;

const ROOM_BGM_MAP = {
    waiting: 'sound/waitingroom.mp3',
    Duel: 'sound/duel.mp3',
    'Team Deathmatch': 'sound/tdm.mp3',
    Deathmatch: 'sound/dm.mp3',
    Zombie: 'sound/zombie.mp3',
    'Relic Hunter': 'sound/relic.mp3'
};

const activeEmojiPopups = new Map();
let roomEmojiListenerUnsub = null;
let roomEmojiRoomId = null;
const seenEmojiEventIds = new Set();
let roomBgmAudio = null;
let currentRoomBgmTrack = '';
let emojiAnimRafId = null;

const BGM_MASTER_GAIN = 0.35;

let roomBgmCtx = null;
let roomBgmGainNode = null;
let lobbyBgmSourceNode = null;
let roomBgmBufferCache = new Map();
let roomBgmActiveBufferSource = null;
let roomBgmPlayToken = 0;

function ensureRoomBgmGraph() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!roomBgmCtx) {
        roomBgmCtx = new Ctx();
        roomBgmGainNode = roomBgmCtx.createGain();
        roomBgmGainNode.gain.value = BGM_MASTER_GAIN;
        roomBgmGainNode.connect(roomBgmCtx.destination);
    }
    if (roomBgmCtx.state === 'suspended') {
        roomBgmCtx.resume().catch(() => {});
    }
    return roomBgmCtx;
}

function attachLobbyBgmToGain(audioEl) {
    if (!audioEl) return;
    const ctx = ensureRoomBgmGraph();
    if (!ctx || !roomBgmGainNode) return;
    if (audioEl.dataset.bgmGraphAttached === '1') {
        audioEl.volume = 1.0;
        return;
    }
    try {
        lobbyBgmSourceNode = ctx.createMediaElementSource(audioEl);
        lobbyBgmSourceNode.connect(roomBgmGainNode);
        audioEl.dataset.bgmGraphAttached = '1';
        audioEl.volume = 1.0;
    } catch (e) {
        audioEl.volume = BGM_MASTER_GAIN;
    }
}

function getEffectiveRoomBgmGain() {
    return BGM_MASTER_GAIN;
}

async function loadRoomBgmBuffer(url) {
    if (roomBgmBufferCache.has(url)) return roomBgmBufferCache.get(url);
    const ctx = ensureRoomBgmGraph();
    if (!ctx) return null;
    const res = await fetch(url);
    const arr = await res.arrayBuffer();
    const buf = await ctx.decodeAudioData(arr);
    roomBgmBufferCache.set(url, buf);
    return buf;
}

function applyRoomBgmGainNow() {
    if (!roomBgmCtx || !roomBgmGainNode) return;
    const target = getEffectiveRoomBgmGain();
    try {
        roomBgmGainNode.gain.setTargetAtTime(target, roomBgmCtx.currentTime, 0.04);
    } catch (e) {
        roomBgmGainNode.gain.value = target;
    }
}

function playMp3Once(fileName, volume = 1.0) {
    if (!fileName || !canPlayGameSfx()) return;
    try {
        const audio = new Audio(fileName);
        audio.preload = 'auto';
        audio.playsInline = true;
        audio.volume = Math.max(0, Math.min(1, Number(volume)));
        audio.play().catch(() => {});
    } catch (e) {}
}

let winSfxAudio = null;

function ensureWinSfxPreloaded() {
    if (!winSfxAudio) {
        winSfxAudio = new Audio('sound/win.mp3');
        winSfxAudio.preload = 'auto';
        winSfxAudio.playsInline = true;
        winSfxAudio.load();
    }
}

function playWinSfxFast() {
    if (!canPlayGameSfx()) return;
    ensureWinSfxPreloaded();
    try {
        winSfxAudio.pause();
        winSfxAudio.currentTime = 0;
        const p = winSfxAudio.play();
        if (p && typeof p.catch === 'function') {
            p.catch(() => playMp3Once('sound/win.mp3'));
        }
    } catch (e) {
        playMp3Once('sound/win.mp3');
    }
}

function getDesiredRoomBgmTrack() {
    if (!currentUser || !currentRoomId || !currentRoomData) return '';
    const gameScreenEl = document.getElementById('game-screen');
    const waitingRoomEl = document.getElementById('tab-waiting-room');
    const inGame = gameScreenEl && !gameScreenEl.classList.contains('hidden');
    const inWaiting = waitingRoomEl && !waitingRoomEl.classList.contains('hidden');

    if (currentRoomData.status === 'waiting' && inWaiting) {
        return ROOM_BGM_MAP.waiting;
    }
    if (inGame && (currentRoomData.status === 'playing' || currentRoomData.status === 'finished')) {
        return ROOM_BGM_MAP[String(currentRoomData.mode || '').trim()] || '';
    }
    return '';
}

function syncRoomBgm() {
    const desired = getDesiredRoomBgmTrack();

    if (document.visibilityState === 'hidden' || !desired) {
        stopRoomBgm();
        return;
    }

        const ctx = ensureRoomBgmGraph();
    if (!ctx || !roomBgmGainNode) return;

    roomBgmGainNode.gain.value = BGM_MASTER_GAIN;
    applyRoomBgmGainNow();

    if (currentRoomBgmTrack === desired && roomBgmActiveBufferSource) return;

    const token = ++roomBgmPlayToken;
    currentRoomBgmTrack = desired;

    if (roomBgmActiveBufferSource) {
        try {
            roomBgmActiveBufferSource.stop();
            roomBgmActiveBufferSource.disconnect();
        } catch (e) {}
        roomBgmActiveBufferSource = null;
    }

    loadRoomBgmBuffer(desired)
        .then((buffer) => {
            if (!buffer || token !== roomBgmPlayToken) return;
            if (getDesiredRoomBgmTrack() !== desired || document.visibilityState === 'hidden') return;

            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.loop = true;
            src.connect(roomBgmGainNode);
            src.start(0);
            roomBgmActiveBufferSource = src;
            applyRoomBgmGainNow();
        })
        .catch(() => {
            bindLobbyBgmGestureUnlock();
        });
}

function stopRoomBgm() {
    currentRoomBgmTrack = '';
    roomBgmPlayToken++;
    if (roomBgmActiveBufferSource) {
        try {
            roomBgmActiveBufferSource.stop();
            roomBgmActiveBufferSource.disconnect();
        } catch (e) {}
        roomBgmActiveBufferSource = null;
    }
    if (roomBgmAudio) {
        try {
            roomBgmAudio.pause();
            roomBgmAudio.volume = 0;
        } catch (e) {}
    }
}

function ensureEmojiAnimLoop() {
    if (emojiAnimRafId) return;
    const tick = () => {
        if (activeEmojiPopups.size === 0) {
            emojiAnimRafId = null;
            return;
        }
        drawBoard();
        emojiAnimRafId = requestAnimationFrame(tick);
    };
    emojiAnimRafId = requestAnimationFrame(tick);
}

function drawPlayerEmojiPopups(players, nowMs = performance.now()) {
    if (!players || activeEmojiPopups.size === 0) return;

    for (const [pKey, popup] of activeEmojiPopups.entries()) {
        const elapsed = nowMs - popup.startAt;
        if (elapsed >= popup.durationMs) {
            activeEmojiPopups.delete(pKey);
            continue;
        }

        const p = players[pKey];
        if (!p) continue;

        const t = elapsed / popup.durationMs;
        const alpha = t < 0.15 ? t / 0.15 : (t > 0.75 ? Math.max(0, (1 - t) / 0.25) : 1);
        const lift = Math.sin(Math.min(1, t) * Math.PI) * (cellSize * 0.22);

        const cx = boardPadding + (p.c + 0.5) * cellSize;
        const topY = p.r === 0
            ? boardPadding + (p.r + 0.45) * cellSize + lift
            : boardPadding + (p.r - 0.58) * cellSize - lift;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.font = `${Math.max(16, Math.floor(cellSize * 0.62))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(popup.emoji, cx, topY);
        ctx.restore();
    }
}

function attachRoomEmojiListener(roomId) {
    if (roomEmojiRoomId === roomId && typeof roomEmojiListenerUnsub === 'function') return;
    detachRoomEmojiListener();

    roomEmojiRoomId = roomId;
    const emojiRef = ref(db, `rooms/${roomId}/emojiEvents`);
    roomEmojiListenerUnsub = onValue(emojiRef, (snap) => {
        if (!snap.exists() || !currentUser) return;
        const myKey = currentUser.username.toLowerCase();
        const now = Date.now();

        Object.entries(snap.val()).forEach(([evKey, ev]) => {
            if (!ev || !ev.emoji || !ev.from) return;
            if (ev.ts && now - Number(ev.ts) > 8000) {
                remove(ref(db, `rooms/${roomId}/emojiEvents/${evKey}`)).catch(() => {});
                return;
            }
            if (seenEmojiEventIds.has(evKey)) return;
            seenEmojiEventIds.add(evKey);

            const fromKey = String(ev.from).toLowerCase();
            activeEmojiPopups.set(fromKey, {
                emoji: ev.emoji,
                startAt: performance.now(),
                durationMs: 2200
            });
            ensureEmojiAnimLoop();
            drawBoard();

            playMp3Once(EMOJI_SFX_MAP[ev.emoji] || ev.sfx, 0.50);

            if (fromKey === myKey) {
                setTimeout(() => {
                    remove(ref(db, `rooms/${roomId}/emojiEvents/${evKey}`)).catch(() => {});
                }, 2500);
            }
        });
    });
}

function detachRoomEmojiListener() {
    if (typeof roomEmojiListenerUnsub === 'function') {
        roomEmojiListenerUnsub();
        roomEmojiListenerUnsub = null;
    }
    roomEmojiRoomId = null;
    seenEmojiEventIds.clear();
    activeEmojiPopups.clear();
    if (emojiAnimRafId) {
        cancelAnimationFrame(emojiAnimRafId);
        emojiAnimRafId = null;
    }
}

document.querySelectorAll('.emoji-send-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
        if (!currentUser || !currentRoomId || !currentRoomData || currentRoomData.status !== 'playing') return;
        const now = Date.now();
        const remainingMs = EMOJI_COOLDOWN_MS - (now - lastEmojiSentAt);
        if (remainingMs > 0) {
            return showToast(`Tunggu ${Math.ceil(remainingMs / 1000)} detik sebelum kirim emoji lagi!`, true);
        }

        const emoji = btn.getAttribute('data-emoji');
        const sfxFile = btn.getAttribute('data-sfx') || EMOJI_SFX_MAP[emoji];
        if (!emoji) return;

        lastEmojiSentAt = now;
        const myKey = currentUser.username.toLowerCase();

        activeEmojiPopups.set(myKey, {
            emoji,
            startAt: performance.now(),
            durationMs: 2200
        });
        ensureEmojiAnimLoop();
        drawBoard();

        const evRef = push(ref(db, `rooms/${currentRoomId}/emojiEvents`));
        await set(evRef, {
            from: myKey,
            emoji,
            sfx: sfxFile || null,
            ts: now
        }).catch(() => {});
    });
});

function spawnRelicCoinPopup(row, col, label = `+${RELIC_COIN_REWARD}`) {
    relicFloatingPopups.push({
        row,
        col,
        label,
        startAt: performance.now(),
        durationMs: 1100
    });
}

function drawRelicCoinPopups(now = performance.now()) {
    if (relicFloatingPopups.length === 0) return;

    for (let i = relicFloatingPopups.length - 1; i >= 0; i--) {
        const p = relicFloatingPopups[i];
        const elapsed = now - p.startAt;
        if (elapsed >= p.durationMs) {
            relicFloatingPopups.splice(i, 1);
            continue;
        }

        const t = elapsed / p.durationMs;
        // Ease-out agar halus dari kotak ke atas pion
        const ease = 1 - Math.pow(1 - t, 3);
        const alpha = t < 0.25 ? t / 0.25 : Math.max(0, 1 - ((t - 0.25) / 0.75));

        const baseX = boardPadding + (p.col + 0.5) * cellSize;
        const startY = boardPadding + (p.row + 0.35) * cellSize;
        const endY = p.row === 0
            ? boardPadding + (p.row + 0.45) * cellSize
            : boardPadding + (p.row - 0.85) * cellSize;
        const currentY = startY + (endY - startY) * ease;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.font = `900 ${Math.max(12, Math.floor(cellSize * 0.38))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = Math.max(2.5, cellSize * 0.08);
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.strokeText(p.label, baseX, currentY);
        ctx.fillStyle = '#fbbf24';
        ctx.fillText(p.label, baseX, currentY);
        ctx.restore();
    }
}

function buildRelicExcludeList(matchPlayers = {}, currentRelics = [], extraCoords = []) {
    const coords = [...extraCoords];
    Object.values(matchPlayers || {}).forEach((p) => {
        if (p && Number.isInteger(p.r) && Number.isInteger(p.c)) {
            coords.push({ r: p.r, c: p.c });
        }
    });
    (currentRelics || []).forEach((item) => {
        if (item && Number.isInteger(item.r) && Number.isInteger(item.c)) {
            coords.push({ r: item.r, c: item.c });
        }
    });
    return coords;
}

async function awardRelicCoinsAtomic(userKey, amount, claimKey) {
    const userRef = ref(db, `users/${userKey}`);
    let committedCoins = null;

    const result = await runTransaction(userRef, (curr) => {
        if (!curr) return curr;
        if (claimKey && curr.lastRelicClaimKey === claimKey) {
            return;
        }
        const nextCoins = Math.max(0, Number(curr.coins || 0)) + Number(amount || 0);
        committedCoins = nextCoins;
        return {
            ...curr,
            coins: nextCoins,
            lastRelicClaimKey: claimKey || curr.lastRelicClaimKey || null
        };
    });

    return {
        committed: Boolean(result.committed && committedCoins !== null),
        coins: committedCoins
    };
}

function isZombieMode(modeName = null) {
    return String(modeName || currentRoomData?.mode || '').trim() === 'Zombie';
}

function isRelicHunterMode(modeName = null) {
    return String(modeName || currentRoomData?.mode || '').trim() === 'Relic Hunter';
}

function generateRelicCoords(count = 14, excludeList = []) {
    const excluded = new Set([
        `${CENTER_GOAL.r},${CENTER_GOAL.c}`,
        ...excludeList.map(p => `${p.r},${p.c}`)
    ]);
    const pool = [];
    for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
            const key = `${r},${c}`;
            if (!excluded.has(key)) pool.push({ r, c });
        }
    }
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, Math.min(count, pool.length));
}

function stopRelicRadarLoop() {
    if (relicRadarRafId) {
        cancelAnimationFrame(relicRadarRafId);
        relicRadarRafId = null;
    }
    relicFloatingPopups.length = 0;
}

function syncRelicRadarLoop(room) {
    if (!room || room.status !== 'playing' || !isRelicHunterMode(room.mode)) {
        stopRelicRadarLoop();
        return;
    }
    if (!relicRadarRafId) {
        const tick = () => {
            if (!currentRoomData || currentRoomData.status !== 'playing' || !isRelicHunterMode(currentRoomData.mode)) {
                relicRadarRafId = null;
                return;
            }
            drawBoard();
            relicRadarRafId = requestAnimationFrame(tick);
        };
        relicRadarRafId = requestAnimationFrame(tick);
    }
}

function isTeamColorMode(modeName) {
    const m = String(modeName || currentRoomData?.mode || '').trim();
    return m === 'Duel' || m === 'Team Deathmatch' || m === 'Zombie';
}

function pickRandomDeathmatchColorIndex(usedColorIndices = []) {
    const allIndices = [0, 1, 2, 3];
    const available = allIndices.filter(idx => !usedColorIndices.includes(idx));
    const pool = available.length > 0 ? available : allIndices;
    return pool[Math.floor(Math.random() * pool.length)];
}

function getTeamSlotIndex(playerObj, modeName = null) {
    const mode = String(modeName || currentRoomData?.mode || '').trim();

    if (mode === 'Deathmatch') {
        if (Number.isInteger(playerObj?.dmColorIndex)) {
            return Math.abs(playerObj.dmColorIndex) % DEFAULT_SLOT_COLORS.length;
        }
        const rawSlot = Number.isInteger(playerObj?.initialSlot)
            ? playerObj.initialSlot
            : (Number.isInteger(playerObj?.slot) ? playerObj.slot : 0);
        return Math.abs(rawSlot) % DEFAULT_SLOT_COLORS.length;
    }

    if (!isTeamColorMode(mode)) {
        const rawSlot = Number.isInteger(playerObj?.initialSlot)
            ? playerObj.initialSlot
            : (Number.isInteger(playerObj?.slot) ? playerObj.slot : 0);
        return Math.abs(rawSlot) % DEFAULT_SLOT_COLORS.length;
    }

    if (isZombieMode(mode)) {
        const role = String(playerObj?.role || '').toLowerCase();
        return role === 'human' ? 3 : 0;
    }

    const teamUpper = playerObj && playerObj.team ? String(playerObj.team).toUpperCase() : '';
    if (teamUpper === 'A') return 0;
    if (teamUpper === 'B') return 3;

    if (playerObj && Number.isInteger(playerObj.slot)) {
        return (Math.abs(playerObj.slot) % 2 === 0) ? 0 : 3;
    }
    return 0;
}

function getTeamDisplayName(teamCode, modeName = null) {
    const t = String(teamCode || '').toUpperCase();
    if (isZombieMode(modeName)) {
        if (t === 'A') return 'Zombie (Merah)';
        if (t === 'B') return 'Human (Biru)';
    }
    if (t === 'A') return 'Tim Merah';
    if (t === 'B') return 'Tim Biru';
    return t ? `Tim ${t}` : '';
}

function getSlotIndex(playerObj, modeName = null) {
    return getTeamSlotIndex(playerObj, modeName);
}

function getDefaultSlotColor(playerObj, modeName = null) {
    return DEFAULT_SLOT_COLORS[getTeamSlotIndex(playerObj, modeName)];
}

function getEquippedSkinObj(playerObj) {
    if (!playerObj || !playerObj.skin) return null;
    return SHOP_ITEMS.find(item => item.id === playerObj.skin) || null;
}

function getSkinHueDeg(playerObj) {
    const skinObj = getEquippedSkinObj(playerObj);
    if (!skinObj || !Array.isArray(skinObj.hueBySlot)) return 0;
    const idx = getSlotIndex(playerObj);
    return skinObj.hueBySlot[idx] ?? 0;
}

function getSkinFilterCss(playerObj) {
    const skinObj = getEquippedSkinObj(playerObj);
    if (!skinObj) return 'none';
    const hue = getSkinHueDeg(playerObj);
    return `hue-rotate(${hue}deg) saturate(2)`;
}

function getPlayerBallColor(playerObj) {
    return getDefaultSlotColor(playerObj);
}

function renderPlayerTokenHtml(playerObj, sizeClass = 'w-8 h-8', textClass = 'text-xl') {
    const skinObj = getEquippedSkinObj(playerObj);
    if (skinObj) {
        const filterCss = getSkinFilterCss(playerObj);
        return `<span class="${sizeClass} flex-shrink-0 flex items-center justify-center ${textClass} leading-none select-none" style="filter:${filterCss};">${skinObj.icon}</span>`;
    }
    const ballColor = getDefaultSlotColor(playerObj);
    return `<span class="${sizeClass} rounded-full flex-shrink-0 inline-block" style="background:${ballColor}"></span>`;
}

let currentUser = null;
let selectedCreateMode = 'Duel';
let currentRoomId = null;
let currentRoomData = null;
let roomListenerUnsub = null;
let pendingInvite = null;
let isMarkedOfflineAway = false;
const visitedRoomIds = new Set();

const DEVICE_ID_STORAGE_KEY = 'wallrush_device_id';
const ACTIVE_SESSION_STORAGE_KEY = 'wallrush_active_session';
let activeSessionId = null;
let isAutoLoggingOut = false;

function getOrCreateDeviceId() {
    let devId = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (!devId) {
        devId = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem(DEVICE_ID_STORAGE_KEY, devId);
    }
    return devId;
}

async function performAutoLogout(reasonText = "Akun otomatis logout karena offline.") {
    if (isAutoLoggingOut) return;
    isAutoLoggingOut = true;

    clearInterval(window.onlineHeartbeatTimer);
    clearTimeout(window.awayOfflineTimer);
    clearInterval(window.presenceStaleSweepTimer);
    clearInterval(offlineRoomSweepTimer);

    if (typeof window.connStateUnsub === 'function') { window.connStateUnsub(); window.connStateUnsub = null; }
    if (typeof window.userProfileUnsub === 'function') { window.userProfileUnsub(); window.userProfileUnsub = null; }
    if (typeof window.lobbyRoomsUnsub === 'function') { window.lobbyRoomsUnsub(); window.lobbyRoomsUnsub = null; }
    if (typeof window.onlineRoomsSnapUnsub === 'function') { window.onlineRoomsSnapUnsub(); window.onlineRoomsSnapUnsub = null; }
    if (typeof window.onlinePresenceUnsub === 'function') { window.onlinePresenceUnsub(); window.onlinePresenceUnsub = null; }
    if (typeof window.inviteListenerUnsub === 'function') { window.inviteListenerUnsub(); window.inviteListenerUnsub = null; }
    if (typeof roomListenerUnsub === 'function') { roomListenerUnsub(); roomListenerUnsub = null; }

    const prevUser = currentUser;
    currentUser = null;
    activeSessionId = null;
    isMarkedOfflineAway = false;
    latestOnlineUsers = [];
    latestOnlinePresenceMap = {};
    latestRoomsSnapshotMap = {};
    activeRoomPlayerKeys = new Set();

    sessionStorage.removeItem('wallrush_user');
    localStorage.removeItem('wallrush_user');
    localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);

        try {
        stopAfkTimer();
        stopRelicRadarLoop();
        stopZombieLoop();
        stopRoomBgm();
        detachRoomEmojiListener();
        cleanupRoomVoiceChat(false);
    } catch (e) {}

    if (prevUser && prevUser.username) {
        const prevKey = prevUser.username.toLowerCase();
        try {
            await remove(ref(db, `online/${prevKey}`));
        } catch (e) {}
    }

    currentRoomId = null;
    currentRoomData = null;

    const lobbyDock = document.getElementById('lobby-online-dock');
    if (lobbyDock) lobbyDock.classList.add('hidden');

    document.getElementById('game-screen')?.classList.add('hidden');
    document.getElementById('victory-modal')?.classList.add('hidden');
    document.getElementById('invite-popup')?.classList.add('hidden');
    document.getElementById('main-app')?.classList.add('hidden');
    document.getElementById('auth-screen')?.classList.remove('hidden');
    syncLobbyBgm();
    switchAuthTab('login');

    if (reasonText) {
        showToast(reasonText, true);
    }

    setTimeout(() => {
        isAutoLoggingOut = false;
    }, 300);
}

// ============================================================================
// VOICE CHAT STATE (MIC, SPEAKER, WEBRTC & ACTIVE SPEAKER INDICATOR)
// ============================================================================
const VOICE_RTC_CONFIG = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        {
            urls: [
                'turn:free.expressturn.com:3478?transport=udp',
                'turn:free.expressturn.com:3478?transport=tcp'
            ],
            username: '000000002112322207',
            credential: 't1RxMi6FRTLS0mszLW/4FVnofsY='
        }
    ],
    iceCandidatePoolSize: 4
};
const voiceState = {
    active: false,
    roomId: null,
    myKey: null,
    micMode: 'ALL',
    speakerMode: 'ALL',
    vadThreshold: 12
};
let voiceAudioCtx = null;
let voiceRawStream = null;
let voiceTxStream = null;
let voiceMicTrack = null;
let voiceMicGainNode = null;
let voiceMicDestNode = null;
let voiceAnalyser = null;
let voiceSourceNode = null;
let voiceVadInterval = null;
let voiceSignalingUnsub = null;
let voiceStatusUnsub = null;
let voiceStatusDisconnectRef = null;
const voicePeers = new Map();
const speakingPlayerKeys = new Set();
const seenVoiceSignalIds = new Set();

function getVoiceCardDomKey(playerKey) {
    return String(playerKey || '').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
}

function setVoiceSpeakingIndicator(playerKey, isSpeaking) {
    const normKey = String(playerKey || '').toLowerCase();
    if (!normKey) return;

    if (isSpeaking) speakingPlayerKeys.add(normKey);
    else speakingPlayerKeys.delete(normKey);

    applyRoomBgmGainNow();

    const domKey = getVoiceCardDomKey(normKey);
    const card = document.getElementById(`player-card-${domKey}`);
    const badge = document.getElementById(`voice-badge-${domKey}`);
    const ring = document.getElementById(`voice-ring-${domKey}`);
        if (card) {
        card.style.boxShadow = isSpeaking ? '0 0 14px rgba(52, 211, 153, 0.45)' : '';
        card.classList.toggle('ring-1', isSpeaking);
        card.classList.toggle('ring-emerald-400', isSpeaking);
    }
    if (badge) {
        badge.className = isSpeaking
            ? 'relative w-5 h-5 rounded-full flex items-center justify-center bg-emerald-400 text-slate-950 scale-110 transition-all'
            : 'relative w-5 h-5 rounded-full flex items-center justify-center bg-slate-800 text-slate-400 transition-all';
    }
    if (ring) ring.classList.toggle('hidden', !isSpeaking);
}

function updateVoiceButtonsUI() {
    const spkBtn = document.getElementById('btn-toggle-speaker');
    const spkIcon = document.getElementById('icon-speaker-state');
    const spkLabel = document.getElementById('label-speaker-state');
    const micBtn = document.getElementById('btn-toggle-mic');
    const micIcon = document.getElementById('icon-mic-state');
    const micLabel = document.getElementById('label-mic-state');

    if (spkBtn && spkIcon && spkLabel) {
        const isSpkOn = voiceState.speakerMode === 'ALL';
        spkLabel.textContent = isSpkOn ? 'ALL' : 'OFF';
        spkIcon.className = isSpkOn ? 'fas fa-volume-up' : 'fas fa-volume-mute';
        spkBtn.className = isSpkOn
            ? 'text-xs bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-300 font-extrabold px-2.5 py-1.5 rounded-xl transition flex items-center gap-1'
            : 'text-xs bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-300 font-extrabold px-2.5 py-1.5 rounded-xl transition flex items-center gap-1';
    }

    if (micBtn && micIcon && micLabel) {
        const isMicOn = voiceState.micMode === 'ALL' && Boolean(voiceMicTrack && voiceMicTrack.enabled);
        micLabel.textContent = isMicOn ? 'ALL' : 'OFF';
        micIcon.className = isMicOn ? 'fas fa-microphone' : 'fas fa-microphone-slash';
        micBtn.className = isMicOn
            ? 'text-xs bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-300 font-extrabold px-2.5 py-1.5 rounded-xl transition flex items-center gap-1'
            : 'text-xs bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-300 font-extrabold px-2.5 py-1.5 rounded-xl transition flex items-center gap-1';
    }
}

// ============================================================================
// SOUND EFFECTS ENGINE (WEB AUDIO API)
// ============================================================================
let sfxAudioCtx = null;

// ============================================================================
// LOBBY BACKSOUND ENGINE (bgm.mp3)
// ============================================================================
let lobbyBgmUnlockBound = false;
let lobbyBgmShouldPlay = false;

function getLobbyBgmAudio() {
    return document.getElementById('lobby-bgm');
}

function pauseLobbyBgmForBackground() {
    lobbyBgmShouldPlay = false;
    stopRoomBgm();
    const audio = getLobbyBgmAudio();
    if (!audio) return;
    try {
        audio.pause();
    } catch (e) {}
}

function isLobbyBgmAllowed() {
    if (document.visibilityState === 'hidden') return false;
    if (!currentUser) return false;
    if (currentRoomId) return false;

    const authEl = document.getElementById('auth-screen');
    const mainAppEl = document.getElementById('main-app');
    const gameScreenEl = document.getElementById('game-screen');
    const waitingRoomEl = document.getElementById('tab-waiting-room');

    if (!authEl || !authEl.classList.contains('hidden')) return false;
    if (!mainAppEl || mainAppEl.classList.contains('hidden')) return false;
    if (gameScreenEl && !gameScreenEl.classList.contains('hidden')) return false;
    if (waitingRoomEl && !waitingRoomEl.classList.contains('hidden')) return false;

    return true;
}

function bindLobbyBgmGestureUnlock() {
    if (lobbyBgmUnlockBound) return;
    lobbyBgmUnlockBound = true;

    const unlockHandler = () => {
        if (lobbyBgmShouldPlay && isLobbyBgmAllowed()) {
                        const audio = getLobbyBgmAudio();
            if (audio) {
                attachLobbyBgmToGain(audio);
                if (roomBgmCtx && roomBgmCtx.state === 'suspended') {
                    roomBgmCtx.resume().catch(() => {});
                }
                audio.play().catch(() => {});
            }
        }
    };

    window.addEventListener('pointerdown', unlockHandler, { passive: true });
    window.addEventListener('keydown', unlockHandler, { passive: true });
}

function syncLobbyBgm() {
    const audio = getLobbyBgmAudio();
    const allow = isLobbyBgmAllowed();
    lobbyBgmShouldPlay = allow;

    if (!audio) return;

    if (!allow) {
        audio.pause();
        syncRoomBgm();
        return;
    }

        stopRoomBgm();
    attachLobbyBgmToGain(audio);
    if (roomBgmGainNode) roomBgmGainNode.gain.value = BGM_MASTER_GAIN;
    audio.loop = true;
    if (audio.paused) {
        audio.play().catch(() => {
            bindLobbyBgmGestureUnlock();
        });
    }
}

function canPlayGameSfx() {
    if (document.visibilityState === 'hidden') return false;
    if (voiceState.active && voiceState.speakerMode === 'OFF') return false;
    return true;
}

function getSfxAudioContext() {
    if (!canPlayGameSfx()) return null;
    if (!sfxAudioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        sfxAudioCtx = new Ctx();
    }
    if (sfxAudioCtx.state === 'suspended') {
        sfxAudioCtx.resume().catch(() => {});
    }
    return sfxAudioCtx;
}

function playToneSequence(notes = [], type = 'sine', volume = 0.12) {
    const ctx = getSfxAudioContext();
    if (!ctx || !Array.isArray(notes) || notes.length === 0) return;

    const startTime = ctx.currentTime;
    notes.forEach(({ freq, duration, delay = 0, endFreq = null }) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(freq, startTime + delay);
        if (endFreq !== null) {
            osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), startTime + delay + duration);
        }

        gain.gain.setValueAtTime(0.0001, startTime + delay);
        gain.gain.linearRampToValueAtTime(volume, startTime + delay + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + delay + duration);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(startTime + delay);
        osc.stop(startTime + delay + duration + 0.02);
    });
}

function playSfx(eventName) {
    switch (eventName) {
        case 'move':
            playToneSequence([{ freq: 520, endFreq: 680, duration: 0.08 }], 'sine', 0.11);
            break;
        case 'wall':
            playToneSequence([{ freq: 190, endFreq: 95, duration: 0.13 }], 'triangle', 0.16);
            break;
        case 'invalid':
            playToneSequence([
                { freq: 210, duration: 0.08, delay: 0 },
                { freq: 165, duration: 0.1, delay: 0.08 }
            ], 'sawtooth', 0.08);
            break;
        case 'relic_coin':
            playToneSequence([
                { freq: 880, duration: 0.08, delay: 0 },
                { freq: 1175, duration: 0.14, delay: 0.07 }
            ], 'sine', 0.12);
            break;
        case 'relic_empty':
            playToneSequence([{ freq: 320, endFreq: 240, duration: 0.1 }], 'sine', 0.08);
            break;
        case 'skill':
            playToneSequence([
                { freq: 440, endFreq: 880, duration: 0.14 }
            ], 'triangle', 0.12);
            break;
        case 'infect':
            playToneSequence([
                { freq: 260, endFreq: 110, duration: 0.22 },
                { freq: 140, endFreq: 75, duration: 0.2, delay: 0.12 }
            ], 'sawtooth', 0.13);
            break;
        case 'win':
            playToneSequence([
                { freq: 523.25, duration: 0.11, delay: 0 },
                { freq: 659.25, duration: 0.11, delay: 0.11 },
                { freq: 783.99, duration: 0.11, delay: 0.22 },
                { freq: 1046.5, duration: 0.26, delay: 0.33 }
            ], 'triangle', 0.14);
            break;
        case 'lose':
            playToneSequence([
                { freq: 392.0, duration: 0.14, delay: 0 },
                { freq: 349.23, duration: 0.14, delay: 0.14 },
                { freq: 293.66, duration: 0.26, delay: 0.28 }
            ], 'sine', 0.12);
            break;
        default:
            break;
    }
}

async function ensureVoiceAudioContext() {
    if (!voiceAudioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        voiceAudioCtx = new Ctx();
    }
    if (voiceAudioCtx.state === 'suspended') {
        try { await voiceAudioCtx.resume(); } catch (e) {}
    }
    return voiceAudioCtx;
}

async function updateVoiceSpeakingStatus(isSpeaking) {
    if (!voiceState.active || !voiceState.roomId || !voiceState.myKey) return;
    try {
        await update(ref(db, `rooms/${voiceState.roomId}/voiceStatus/${voiceState.myKey}`), {
            speaking: Boolean(isSpeaking),
            micMode: voiceState.micMode,
            ts: Date.now()
        });
    } catch (e) {}
}

async function sendVoiceSignal(payload) {
    if (!voiceState.active || !voiceState.roomId || !voiceState.myKey) return;
    try {
        const sigRef = push(ref(db, `rooms/${voiceState.roomId}/voiceSignaling`));
        await set(sigRef, {
            id: sigRef.key,
            from: voiceState.myKey,
            to: payload.to || null,
            type: payload.type,
            sdp: payload.sdp ? { type: payload.sdp.type, sdp: payload.sdp.sdp } : null,
            candidate: payload.candidate || null,
            ts: Date.now()
        });
    } catch (e) {}
}

async function setupVoiceLocalMic() {
    await ensureVoiceAudioContext();
    if (!voiceTxStream) voiceTxStream = new MediaStream();
    if (!voiceMicTrack) {
        try {
            voiceRawStream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
                video: false
            });
            const tracks = voiceRawStream.getAudioTracks();
            if (!tracks || tracks.length === 0) return false;
            voiceMicTrack = tracks[0];
            voiceMicTrack.enabled = voiceState.micMode === 'ALL';

            voiceSourceNode = voiceAudioCtx.createMediaStreamSource(voiceRawStream);
            voiceMicGainNode = voiceAudioCtx.createGain();
            voiceMicGainNode.gain.value = 0.75;
            voiceMicDestNode = voiceAudioCtx.createMediaStreamDestination();

            voiceSourceNode.connect(voiceMicGainNode);
            voiceMicGainNode.connect(voiceMicDestNode);

            const processedTrack = voiceMicDestNode.stream.getAudioTracks()[0];
            if (processedTrack) {
                processedTrack.enabled = voiceState.micMode === 'ALL';
                voiceTxStream.addTrack(processedTrack);
            } else {
                voiceTxStream.addTrack(voiceMicTrack);
            }

            for (const entry of voicePeers.values()) {
                attachVoiceTrackToPeer(entry.pc);
            }

            voiceAnalyser = voiceAudioCtx.createAnalyser();
            voiceAnalyser.fftSize = 256;
            voiceAnalyser.smoothingTimeConstant = 0.55;
            voiceMicGainNode.connect(voiceAnalyser);

            startLocalVoiceVad();
            return true;
        } catch (err) {
            return false;
        }
    }
    voiceMicTrack.enabled = voiceState.micMode === 'ALL';
    return true;
}

function startLocalVoiceVad() {
    if (voiceVadInterval) clearInterval(voiceVadInterval);
    if (!voiceAnalyser || !voiceState.myKey) return;

    const dataArr = new Uint8Array(voiceAnalyser.frequencyBinCount);
    let lastSpeakingState = false;
    let lastSpeakDetectedAt = 0;

    voiceVadInterval = setInterval(() => {
        if (!voiceState.active || !voiceAnalyser || !voiceState.myKey) return;
        const canSpeak = voiceState.micMode === 'ALL' && voiceMicTrack && voiceMicTrack.enabled;
        const now = Date.now();
        let isSpeakingNow = false;

        if (canSpeak) {
            voiceAnalyser.getByteFrequencyData(dataArr);
            let sum = 0;
            for (let i = 0; i < dataArr.length; i++) sum += dataArr[i];
            const lvl = Math.min(100, Math.round((sum / dataArr.length / 128) * 100));
            if (lvl >= voiceState.vadThreshold) {
                lastSpeakDetectedAt = now;
                isSpeakingNow = true;
            } else if (lastSpeakingState && (now - lastSpeakDetectedAt) < 250) {
                isSpeakingNow = true;
            }
        }

        setVoiceSpeakingIndicator(voiceState.myKey, isSpeakingNow);

        if (isSpeakingNow !== lastSpeakingState) {
            lastSpeakingState = isSpeakingNow;
            updateVoiceSpeakingStatus(isSpeakingNow);
        }
    }, 120);
}

function attachVoiceTrackToPeer(pc) {
    if (!pc || !voiceTxStream) return;
    const audioTracks = voiceTxStream.getAudioTracks();
    if (audioTracks.length === 0) return;
    const primaryTrack = audioTracks[0];
    const senders = pc.getSenders();
    const existingAudioSender = senders.find(s => s.track && s.track.kind === 'audio');

    if (existingAudioSender) {
        if (existingAudioSender.track.id !== primaryTrack.id) {
            existingAudioSender.replaceTrack(primaryTrack).catch(() => {});
        }
        return;
    }
    pc.addTrack(primaryTrack, voiceTxStream);
}

function applyVoiceSpeakerToPeers() {
    const canHear = voiceState.speakerMode === 'ALL';
    for (const [pid, entry] of voicePeers.entries()) {
        if (entry.audioEl) {
            entry.audioEl.muted = !canHear;
            if (canHear && entry.audioEl.srcObject) {
                entry.audioEl.play().catch(() => {});
            }
        }
        if (!canHear) setVoiceSpeakingIndicator(pid, false);
    }
}

async function flushPendingVoiceIce(entry) {
    if (!entry || !entry.pc || !entry.pc.remoteDescription || !Array.isArray(entry.pendingIce)) return;
    while (entry.pendingIce.length > 0) {
        const cand = entry.pendingIce.shift();
        try {
            await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch (e) {}
    }
}

function ensureVoicePeer(peerKey) {
    const k = String(peerKey || '').toLowerCase();
    if (!k || k === voiceState.myKey) return null;
    let entry = voicePeers.get(k);
    if (entry) return entry;

    const container = document.getElementById('remote-voice-container');
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.volume = 1.0;
    audioEl.muted = voiceState.speakerMode !== 'ALL';
    if (container) container.appendChild(audioEl);

    const pc = new RTCPeerConnection(VOICE_RTC_CONFIG);
    const remoteStream = new MediaStream();
    audioEl.srcObject = remoteStream;

    entry = {
        pc,
        audioEl,
        remoteStream,
        makingOffer: false,
        polite: String(voiceState.myKey) > k,
        pendingIce: [],
        pendingOffer: null,
        iceRecovering: false
    };

    attachVoiceTrackToPeer(pc);

    pc.onicecandidate = (ev) => {
        if (ev.candidate) {
            sendVoiceSignal({ type: 'ice', to: k, candidate: ev.candidate.toJSON() });
        }
    };

    pc.ontrack = (ev) => {
        const stream = (ev.streams && ev.streams[0]) ? ev.streams[0] : remoteStream;
        if (!ev.streams || !ev.streams[0]) {
            remoteStream.addTrack(ev.track);
        }
        entry.audioEl.srcObject = stream;
        entry.audioEl.volume = 1.0;
        entry.audioEl.muted = voiceState.speakerMode !== 'ALL';
        if (voiceState.speakerMode === 'ALL') {
            entry.audioEl.play().catch(() => {});
        }
    };

    const handleIceRecovery = () => {
        const st = pc.iceConnectionState;
        if (st === 'connected' || st === 'completed') {
            entry.iceRecovering = false;
            entry.audioEl.muted = voiceState.speakerMode !== 'ALL';
            if (voiceState.speakerMode === 'ALL') {
                entry.audioEl.play().catch(() => {});
            }
        } else if (st === 'failed' && !entry.iceRecovering) {
            entry.iceRecovering = true;
            try { pc.restartIce(); } catch (e) {}
            if (String(voiceState.myKey) < k) {
                sendVoiceOffer(k, entry).finally(() => {
                    entry.iceRecovering = false;
                });
            } else {
                entry.iceRecovering = false;
            }
        }
    };

    pc.oniceconnectionstatechange = handleIceRecovery;
    pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
            handleIceRecovery();
        } else if (pc.connectionState === 'failed') {
            handleIceRecovery();
        }
    };

    pc.onnegotiationneeded = async () => {
        if (String(voiceState.myKey) < k) await sendVoiceOffer(k, entry);
    };

    voicePeers.set(k, entry);
    return entry;
}

async function sendVoiceOffer(peerKey, entry) {
    if (!entry || !entry.pc || entry.makingOffer) return;
    try {
        entry.makingOffer = true;
        attachVoiceTrackToPeer(entry.pc);
        const offer = await entry.pc.createOffer({ offerToReceiveAudio: true });
        if (entry.pc.signalingState !== 'stable') return;
        await entry.pc.setLocalDescription(offer);
        await sendVoiceSignal({ type: 'offer', to: peerKey, sdp: entry.pc.localDescription });
    } catch (e) {} finally {
        entry.makingOffer = false;
    }
}

async function handleVoiceSignalMessage(msg, snapKey = null) {
    if (!voiceState.active || !msg || !msg.from) return;
    const fromKey = String(msg.from).toLowerCase();
    if (fromKey === voiceState.myKey) return;
    if (msg.to && String(msg.to).toLowerCase() !== voiceState.myKey) return;

    const signalNodeKey = snapKey || msg.id;
    const sigId = signalNodeKey || `${fromKey}_${msg.type}_${msg.ts || ''}`;
    if (seenVoiceSignalIds.has(sigId)) return;
    seenVoiceSignalIds.add(sigId);
    if (seenVoiceSignalIds.size > 500) {
        const oldestKey = seenVoiceSignalIds.values().next().value;
        seenVoiceSignalIds.delete(oldestKey);
    }

    const removeProcessedSignal = () => {
        if (signalNodeKey && voiceState.roomId) {
            remove(ref(db, `rooms/${voiceState.roomId}/voiceSignaling/${signalNodeKey}`)).catch(() => {});
        }
    };

    if (msg.type === 'join') {
        const entry = ensureVoicePeer(fromKey);
        if (entry) {
            attachVoiceTrackToPeer(entry.pc);
            if (String(voiceState.myKey) < fromKey) {
                await sendVoiceOffer(fromKey, entry);
            } else {
                await sendVoiceSignal({ type: 'join', to: fromKey });
            }
        }
        removeProcessedSignal();
        return;
    }

    if (msg.type === 'leave') {
        const entry = voicePeers.get(fromKey);
        if (entry) {
            try { entry.pc.close(); } catch (e) {}
            if (entry.audioEl && entry.audioEl.parentNode) entry.audioEl.parentNode.removeChild(entry.audioEl);
            voicePeers.delete(fromKey);
        }
        setVoiceSpeakingIndicator(fromKey, false);
        removeProcessedSignal();
        return;
    }

    const entry = ensureVoicePeer(fromKey);
    if (!entry || !entry.pc) return;

    if (msg.type === 'offer' && msg.sdp) {
        const offerCollision = entry.makingOffer || entry.pc.signalingState !== 'stable';
        if (offerCollision && !entry.polite) {
            entry.pendingOffer = msg.sdp;
            setTimeout(() => {
                if (entry.pendingOffer && entry.pc.signalingState === 'stable' && !entry.makingOffer) {
                    const queuedSdp = entry.pendingOffer;
                    entry.pendingOffer = null;
                    handleVoiceSignalMessage({ from: fromKey, to: voiceState.myKey, type: 'offer', sdp: queuedSdp });
                }
            }, 250);
            return;
        }
        try {
            entry.pendingOffer = null;
            attachVoiceTrackToPeer(entry.pc);
            if (offerCollision) {
                await Promise.all([
                    entry.pc.setLocalDescription({ type: 'rollback' }),
                    entry.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp))
                ]);
            } else {
                await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            }
            await flushPendingVoiceIce(entry);
            const answer = await entry.pc.createAnswer();
            await entry.pc.setLocalDescription(answer);
            await sendVoiceSignal({ type: 'answer', to: fromKey, sdp: entry.pc.localDescription });
        } catch (e) {}
        removeProcessedSignal();
    } else if (msg.type === 'answer' && msg.sdp) {
        try {
            if (entry.pc.signalingState === 'have-local-offer') {
                await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
                await flushPendingVoiceIce(entry);
            }
        } catch (e) {}
        removeProcessedSignal();
    } else if (msg.type === 'ice' && msg.candidate) {
        if (entry.pc.remoteDescription) {
            try {
                await entry.pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
            } catch (e) {}
        } else {
            entry.pendingIce.push(msg.candidate);
        }
        removeProcessedSignal();
    }
}

async function startRoomVoiceChat(roomId) {
    if (!roomId || !currentUser) return;
    const myKey = currentUser.username.toLowerCase();
    if (voiceState.active && voiceState.roomId === roomId) return;

    cleanupRoomVoiceChat(false);

    voiceState.active = true;
    voiceState.roomId = roomId;
    voiceState.myKey = myKey;
    voiceState.micMode = 'ALL';
    voiceState.speakerMode = 'ALL';
    updateVoiceButtonsUI();

    const micOk = await setupVoiceLocalMic();
    if (micOk && voiceMicTrack) {
        voiceMicTrack.enabled = true;
        voiceState.micMode = 'ALL';
    } else {
        voiceState.micMode = 'OFF';
        showToast("Mic OFF: izinkan akses mikrofon di browser/HP.", true);
    }
    updateVoiceButtonsUI();

    const myStatusRef = ref(db, `rooms/${roomId}/voiceStatus/${myKey}`);
    voiceStatusDisconnectRef = onDisconnect(myStatusRef);
    voiceStatusDisconnectRef.remove().catch(() => {});
    await set(myStatusRef, { speaking: false, micMode: voiceState.micMode, ts: Date.now() });

    const statusListRef = ref(db, `rooms/${roomId}/voiceStatus`);
    voiceStatusUnsub = onValue(statusListRef, (snap) => {
        if (!voiceState.active) return;
        const statuses = snap.exists() ? snap.val() : {};
        Object.entries(statuses).forEach(([pKey, st]) => {
            const normKey = String(pKey || '').toLowerCase();
            if (!normKey || normKey === myKey) return;
            const canShow = voiceState.speakerMode === 'ALL' && Boolean(st?.speaking);
            setVoiceSpeakingIndicator(normKey, canShow);
        });
    });

    const sigListRef = ref(db, `rooms/${roomId}/voiceSignaling`);
    voiceSignalingUnsub = onValue(sigListRef, (snap) => {
        if (!snap.exists() || !voiceState.active) return;
        const now = Date.now();
        Object.entries(snap.val()).forEach(([k, msg]) => {
            if (!msg) return;
            if (msg.ts && now - Number(msg.ts) > 15000) {
                remove(ref(db, `rooms/${roomId}/voiceSignaling/${k}`)).catch(() => {});
                return;
            }
            handleVoiceSignalMessage(msg, k);
        });
    });

    await sendVoiceSignal({ type: 'join' });

    const roomParticipants = {
        ...(currentRoomData?.players || {}),
        ...(currentRoomData?.matchPlayers || {})
    };
    for (const otherKey of Object.keys(roomParticipants)) {
        const k = String(otherKey).toLowerCase();
        if (k && k !== myKey) {
            const pEntry = ensureVoicePeer(k);
            if (pEntry) {
                attachVoiceTrackToPeer(pEntry.pc);
                if (myKey < k) {
                    await sendVoiceOffer(k, pEntry);
                }
            }
        }
    }
}

function cleanupRoomVoiceChat(notifyLeave = true) {
    const prevRoomId = voiceState.roomId;
    const prevMyKey = voiceState.myKey;

    if (notifyLeave && voiceState.active) sendVoiceSignal({ type: 'leave' });
    voiceState.active = false;
    voiceState.roomId = null;
    voiceState.micMode = 'OFF';
    voiceState.speakerMode = 'OFF';
    speakingPlayerKeys.clear();
    seenVoiceSignalIds.clear();

    if (prevMyKey) {
        setVoiceSpeakingIndicator(prevMyKey, false);
    }

    if (voiceVadInterval) { clearInterval(voiceVadInterval); voiceVadInterval = null; }
    if (typeof voiceStatusUnsub === 'function') { voiceStatusUnsub(); voiceStatusUnsub = null; }
    if (typeof voiceSignalingUnsub === 'function') { voiceSignalingUnsub(); voiceSignalingUnsub = null; }
    if (voiceStatusDisconnectRef) {
        try { voiceStatusDisconnectRef.cancel(); } catch (e) {}
        voiceStatusDisconnectRef = null;
    }
    if (prevRoomId && prevMyKey) {
        remove(ref(db, `rooms/${prevRoomId}/voiceStatus/${prevMyKey}`)).catch(() => {});
    }

    for (const entry of voicePeers.values()) {
        try { entry.pc.close(); } catch (e) {}
        if (entry.audioEl && entry.audioEl.parentNode) entry.audioEl.parentNode.removeChild(entry.audioEl);
    }
    voicePeers.clear();

    if (voiceSourceNode) { try { voiceSourceNode.disconnect(); } catch (e) {} voiceSourceNode = null; }
    if (voiceMicGainNode) { try { voiceMicGainNode.disconnect(); } catch (e) {} voiceMicGainNode = null; }
    voiceMicDestNode = null;
    voiceAnalyser = null;

    if (voiceMicTrack) {
        voiceMicTrack.enabled = false;
        try { voiceMicTrack.stop(); } catch (e) {}
        voiceMicTrack = null;
    }
    if (voiceRawStream) { voiceRawStream.getTracks().forEach(t => { t.enabled = false; try { t.stop(); } catch (e) {} }); voiceRawStream = null; }
    voiceTxStream = null;
    updateVoiceButtonsUI();
}

document.getElementById('btn-toggle-speaker')?.addEventListener('click', async () => {
    await ensureVoiceAudioContext();
    const nextSpeakerMode = voiceState.speakerMode === 'ALL' ? 'OFF' : 'ALL';
    voiceState.speakerMode = nextSpeakerMode;

    if (nextSpeakerMode === 'OFF' && voiceState.micMode === 'ALL') {
        voiceState.micMode = 'OFF';
        if (voiceMicTrack) voiceMicTrack.enabled = false;
        if (voiceState.myKey) {
            setVoiceSpeakingIndicator(voiceState.myKey, false);
            await updateVoiceSpeakingStatus(false);
        }
    }

    applyVoiceSpeakerToPeers();
    updateVoiceButtonsUI();
    showToast(`Speaker: ${voiceState.speakerMode}`);
});

document.getElementById('btn-toggle-mic')?.addEventListener('click', async () => {
    await ensureVoiceAudioContext();
    if (voiceState.micMode === 'ALL') {
        voiceState.micMode = 'OFF';
        if (voiceMicTrack) voiceMicTrack.enabled = false;
        if (voiceState.myKey) {
            setVoiceSpeakingIndicator(voiceState.myKey, false);
            await updateVoiceSpeakingStatus(false);
        }
        updateVoiceButtonsUI();
        showToast('Mic: OFF');
    } else {
        const ok = await setupVoiceLocalMic();
        if (!ok) {
            voiceState.micMode = 'OFF';
            updateVoiceButtonsUI();
            return showToast('Izin mikrofon ditolak atau tidak tersedia!', true);
        }
        voiceState.micMode = 'ALL';
        voiceState.speakerMode = 'ALL';
        if (voiceMicTrack) voiceMicTrack.enabled = true;
        applyVoiceSpeakerToPeers();
        for (const [peerKey, entry] of voicePeers.entries()) {
            attachVoiceTrackToPeer(entry.pc);
            if (String(voiceState.myKey) < peerKey) await sendVoiceOffer(peerKey, entry);
        }
        updateVoiceButtonsUI();
        showToast('Mic & Speaker: ALL');
    }
});

// ============================================================================
// 3. SISTEM UI & NOTIFIKASI
// ============================================================================
function showToast(msg, isError = false) {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.className = `fixed top-4 left-1/2 transform -translate-x-1/2 z-50 px-5 py-2.5 rounded-full font-semibold text-sm shadow-xl transition-all duration-300 ${
        isError ? 'bg-rose-600 border-rose-400 text-white' : 'bg-amber-500 border-amber-300 text-slate-950'
    }`;
    toast.classList.remove('hidden');
    clearTimeout(window.toastTimer);
    window.toastTimer = setTimeout(() => toast.classList.add('hidden'), 3000);
}

window.switchAuthTab = (tab) => {
    document.getElementById('form-login').classList.add('hidden');
    document.getElementById('form-register').classList.add('hidden');
    document.getElementById('form-forgot').classList.add('hidden');
    document.getElementById(`form-${tab}`).classList.remove('hidden');
};

function setMainNavHidden(isHidden) {
    const navEl = document.querySelector('#main-app nav')
        || document.getElementById('bottom-nav')
        || document.querySelector('.bottom-nav');
    if (navEl) navEl.classList.toggle('hidden', Boolean(isHidden));
}

window.switchMainTab = (tabName) => {
    ['lobby', 'ranking', 'shop', 'profile', 'waiting-room'].forEach(t => {
        document.getElementById(`tab-${t}`).classList.add('hidden');
    });
    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.classList.remove('text-indigo-400', 'text-amber-400');
        btn.classList.add('text-slate-400');
    });

    const dockEl = document.getElementById('lobby-online-dock');

    if (currentRoomId && currentRoomData && currentRoomData.status === 'waiting') {
        setMainNavHidden(true);
        document.getElementById('tab-waiting-room').classList.remove('hidden');
        if (dockEl) dockEl.classList.remove('hidden');
        syncLobbyDockMode();
        const lobbyNav = document.getElementById('nav-lobby');
        if (lobbyNav) {
            lobbyNav.classList.remove('text-slate-400');
            lobbyNav.classList.add('text-amber-400');
        }
        return;
    }

    setMainNavHidden(tabName === 'waiting-room');
    document.getElementById(`tab-${tabName}`).classList.remove('hidden');
    if (dockEl) dockEl.classList.toggle('hidden', tabName !== 'lobby');
    syncLobbyDockMode();

    const activeNav = document.getElementById(`nav-${tabName}`);
    if (activeNav) {
        activeNav.classList.remove('text-slate-400');
        activeNav.classList.add('text-amber-400');
        activeNav.blur();
    }

    if (tabName === 'ranking') loadLeaderboard();
    if (tabName === 'shop') renderShop();
    if (tabName === 'profile') renderProfile();
    syncLobbyBgm();
};

// ============================================================================
// 4. SISTEM AUTHENTIKASI (LOGIN, REGISTER, LUPA PASSWORD - FIREBASE RTDB)
// ============================================================================
document.getElementById('form-register').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('reg-username').value.trim().toUpperCase();
    const password = document.getElementById('reg-password').value.toLowerCase();
    const pin = document.getElementById('reg-pin').value.trim();

    if (username.length < 1 || username.length > 7) return showToast("Username harus 1 sampai 7 karakter!", true);
    if (!/^[A-Z0-9_]+$/.test(username)) return showToast("Username hanya boleh huruf, angka, dan underscore!", true);
    if (password.length < 1 || password.length > 7) return showToast("Password harus 1 sampai 7 karakter!", true);
    if (!/^\d{6}$/.test(pin)) return showToast("PIN harus tepat 6 digit angka!", true);

    const userRef = ref(db, `users/${username.toLowerCase()}`);
    const snap = await get(userRef);
    if (snap.exists()) return showToast("Username sudah digunakan!", true);

    await set(userRef, {
        username,
        password,
        pin,
        coins: 10000,
        points: 0,
        wins: 0,
        matches: 0,
        equippedSkin: 'classic',
        ownedSkins: ['classic']
    });

    showToast("Pendaftaran berhasil! Silakan login.");
    switchAuthTab('login');
    document.getElementById('login-username').value = username;
});

document.getElementById('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const usernameInput = document.getElementById('login-username').value.trim().toUpperCase();
    const passwordInput = document.getElementById('login-password').value.toLowerCase();

    if (usernameInput.length < 1 || usernameInput.length > 7) return showToast("Username harus 1 sampai 7 karakter!", true);
    if (passwordInput.length < 1 || passwordInput.length > 7) return showToast("Password harus 1 sampai 7 karakter!", true);

    const userRef = ref(db, `users/${usernameInput.toLowerCase()}`);
    const snap = await get(userRef);
    if (!snap.exists()) return showToast("Username tidak ditemukan!", true);

    const userData = snap.val();
    if (userData.password.toLowerCase() !== passwordInput) return showToast("Password salah!", true);

    const targetKey = userData.username.toLowerCase();
    const devId = getOrCreateDeviceId();
    const existingDeviceSession = JSON.parse(localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY) || 'null');

    if (
        existingDeviceSession &&
        existingDeviceSession.deviceId === devId &&
        existingDeviceSession.usernameKey &&
        existingDeviceSession.usernameKey !== targetKey
    ) {
        const activeOtherSnap = await get(ref(db, `online/${existingDeviceSession.usernameKey}`));
        if (activeOtherSnap.exists() && activeOtherSnap.val()?.online !== false) {
            return showToast(
                `Perangkat ini sedang dipakai akun ${existingDeviceSession.usernameKey.toUpperCase()}. Logout akun tersebut dulu!`,
                true
            );
        }
    }

    userData.username = userData.username.toUpperCase();
    loginSuccess(userData);
});

document.getElementById('form-forgot').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('forgot-username').value.trim().toUpperCase();
    const pin = document.getElementById('forgot-pin').value.trim();
    const newPass = document.getElementById('forgot-newpass').value.toLowerCase();

    if (username.length < 1 || username.length > 7) return showToast("Username harus 1 sampai 7 karakter!", true);
    if (newPass.length < 1 || newPass.length > 7) return showToast("Password baru harus 1 sampai 7 karakter!", true);

    const userRef = ref(db, `users/${username.toLowerCase()}`);
    const snap = await get(userRef);
    if (!snap.exists()) return showToast("Username tidak ditemukan!", true);

    const userData = snap.val();
    if (userData.pin !== pin) return showToast("PIN 6 angka tidak cocok!", true);

    await update(userRef, { password: newPass });
    showToast("Password berhasil diubah! Silakan login.");
    switchAuthTab('login');
    document.getElementById('login-username').value = username;
});

function loginSuccess(userData) {
    userData.username = userData.username.toUpperCase();
    currentUser = userData;

    const myKey = currentUser.username.toLowerCase();
    const devId = getOrCreateDeviceId();
    activeSessionId = `${devId}_${Date.now()}`;

    sessionStorage.setItem('wallrush_user', myKey);
    localStorage.setItem('wallrush_user', myKey);
    localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify({
        deviceId: devId,
        usernameKey: myKey,
        sessionId: activeSessionId
    }));

    document.getElementById('auth-screen').classList.add('hidden');
    document.getElementById('main-app').classList.remove('hidden');

    if (typeof window.userProfileUnsub === 'function') window.userProfileUnsub();
    window.userProfileUnsub = onValue(ref(db, `users/${myKey}`), (snap) => {
        if (!currentUser || currentUser.username.toLowerCase() !== myKey) return;
        if (snap.exists()) {
            const val = snap.val();
            val.username = val.username.toUpperCase();
            currentUser = val;
            updateHeaderUI();
        }
    });

    if (typeof window.connStateUnsub === 'function') window.connStateUnsub();

    const onlineRef = ref(db, `online/${myKey}`);
    const buildPresencePayload = () => ({
        username: currentUser.username.toUpperCase(),
        online: true,
        deviceId: devId,
        sessionId: activeSessionId,
        status: currentRoomId ? 'in_room' : 'lobby',
        lastActiveAt: Date.now(),
        lastSeen: serverTimestamp()
    });

    isMarkedOfflineAway = false;
    const isPageActivelyVisible = () => document.visibilityState === 'visible' && navigator.onLine !== false;

    const syncOnlinePresence = () => {
        if (!currentUser || isMarkedOfflineAway || !isPageActivelyVisible()) return;
        const payload = buildPresencePayload();
        update(onlineRef, payload).catch(() => set(onlineRef, payload).catch(() => {}));
    };

    const activateOnlinePresence = () => {
        if (!currentUser || !isPageActivelyVisible()) return;
        isMarkedOfflineAway = false;
        onDisconnect(onlineRef).remove().catch(() => {});
        syncOnlinePresence();
    };

    activateOnlinePresence();

    window.connStateUnsub = onValue(ref(db, '.info/connected'), (connSnap) => {
        if (!currentUser) return;
        if (connSnap.val() === true && !isMarkedOfflineAway && isPageActivelyVisible()) {
            syncOnlinePresence();
        } else if (connSnap.val() === false && navigator.onLine === false) {
            performAutoLogout("Koneksi terputus (offline). Akun otomatis logout.");
        }
    });

    const startHeartbeatTimer = () => {
        clearInterval(window.onlineHeartbeatTimer);
        window.onlineHeartbeatTimer = setInterval(() => {
            if (!currentUser) return;
            if (navigator.onLine === false) {
                performAutoLogout("Offline terdeteksi. Akun otomatis logout.");
                return;
            }
            if (!isMarkedOfflineAway && isPageActivelyVisible()) syncOnlinePresence();
        }, 15000);
    };

    startHeartbeatTimer();

    if (!window.visibilitySyncBound) {
        window.visibilitySyncBound = true;
        clearTimeout(window.awayOfflineTimer);

        window.addEventListener('offline', () => {
            if (currentUser) performAutoLogout("Perangkat sedang offline. Akun otomatis logout.");
        });

        document.addEventListener('visibilitychange', () => {
            if (!currentUser) return;
            const activeKey = currentUser.username.toLowerCase();

            if (document.visibilityState === 'visible') {
                clearTimeout(window.awayOfflineTimer);
                window.awayOfflineTimer = null;
                if (navigator.onLine === false) {
                    performAutoLogout("Perangkat sedang offline. Akun otomatis logout.");
                    return;
                }
                if (!isMarkedOfflineAway) {
                    syncOnlinePresence();
                    startHeartbeatTimer();
                    syncLobbyBgm();
                }

            } else if (document.visibilityState === 'hidden') {
                pauseLobbyBgmForBackground();
                clearInterval(window.onlineHeartbeatTimer);
                clearTimeout(window.awayOfflineTimer);

                window.awayOfflineTimer = setTimeout(() => {
                    if (currentUser && document.visibilityState === 'hidden') {
                        isMarkedOfflineAway = true;
                        remove(ref(db, `online/${activeKey}`)).catch(() => {});
                        performAutoLogout("Sesi berakhir karena lama di latar belakang / offline.");
                    }
                }, 50000);
            }
        });

        window.addEventListener('focus', () => {
            if (!currentUser || isMarkedOfflineAway || !isPageActivelyVisible()) return;
            clearTimeout(window.awayOfflineTimer);
            window.awayOfflineTimer = null;
            syncOnlinePresence();
            startHeartbeatTimer();
        });
    }

    listenLobbyRooms();
    listenOnlinePlayers();
    listenInvites();
    sweepOrphanRoomsOnce();
    switchMainTab('lobby');
    syncLobbyBgm();
}

function getRankBadgeContent(rankNum) {
    const n = Number(rankNum);
    if (!Number.isFinite(n) || n < 1) {
        return { text: '#-', isMedal: false };
    }
    if (n === 1) return { text: '🥇', isMedal: true };
    if (n === 2) return { text: '🥈', isMedal: true };
    if (n === 3) return { text: '🥉', isMedal: true };
    return { text: `#${n}`, isMedal: false };
}

function applyRankBadgeToElement(el, rankNum, medalClass = 'text-2xl', hashClass = 'text-sm font-black') {
    if (!el) return;
    const badge = getRankBadgeContent(rankNum);
    el.textContent = badge.text;
    el.classList.remove('text-xs', 'text-sm', 'text-lg', 'text-xl', 'text-2xl', 'text-3xl', 'font-black');
    if (badge.isMedal) {
        medalClass.split(' ').filter(Boolean).forEach(cls => el.classList.add(cls));
    } else {
        hashClass.split(' ').filter(Boolean).forEach(cls => el.classList.add(cls));
    }
}

async function syncCurrentUserRankBadge() {
    if (!currentUser) return;
    const myKey = currentUser.username.toLowerCase();
    const headerBadge = document.getElementById('header-rank-badge');

    try {
        const snap = await get(ref(db, 'users'));
        if (!snap.exists() || !currentUser) return;

        const sorted = Object.values(snap.val())
            .filter(Boolean)
            .sort((a, b) => (b.points || 0) - (a.points || 0));

        const idx = sorted.findIndex(u => String(u.username || '').toLowerCase() === myKey);
        const rankNum = idx >= 0 ? idx + 1 : null;
        currentUser = { ...currentUser, rankPosition: rankNum };

        applyRankBadgeToElement(headerBadge, rankNum, 'text-2xl', 'text-sm font-black');

        const profileTab = document.getElementById('tab-profile');
        if (profileTab && !profileTab.classList.contains('hidden')) {
            const avatar = document.getElementById('profile-avatar');
            applyRankBadgeToElement(avatar, rankNum, 'text-4xl', 'text-xl font-black');
        }
    } catch (err) {
        console.error("Gagal memuat ranking user:", err);
    }
}

function updateHeaderUI() {
    if (!currentUser) return;
    document.getElementById('header-username').textContent = currentUser.username.toUpperCase();
    document.getElementById('header-coins').textContent = formatCompactNumber(currentUser.coins);
    document.getElementById('header-points').textContent = formatCompactNumber(currentUser.points);
    applyRankBadgeToElement(
        document.getElementById('header-rank-badge'),
        currentUser.rankPosition,
        'text-2xl',
        'text-sm font-black'
    );
    syncCurrentUserRankBadge();
}

document.getElementById('btn-logout').addEventListener('click', async () => {
    clearInterval(window.onlineHeartbeatTimer);
    clearTimeout(window.awayOfflineTimer);
    if (currentUser) {
        try { await remove(ref(db, `online/${currentUser.username.toLowerCase()}`)); } catch (err) {}
    }
    sessionStorage.removeItem('wallrush_user');
    location.reload();
});

function applyLeavePenaltySync(room) {
    if (isRelicHunterMode(room?.mode)) return;
    if (!currentUser || !room || room.status !== 'playing' || leavePenaltyAppliedForMatch) return;
    leavePenaltyAppliedForMatch = true;

    const myKey = currentUser.username.toLowerCase();
    const nextPoints = Math.max(0, Number(currentUser.points || 0) - 5);
    const nextMatches = Number(currentUser.matches || 0) + 1;
    currentUser = { ...currentUser, points: nextPoints, matches: nextMatches };
    updateHeaderUI();
    update(ref(db, `users/${myKey}`), { points: nextPoints, matches: nextMatches }).catch(() => {});
}

async function applyLeavePenaltyAsync(room) {
    if (isRelicHunterMode(room?.mode)) return;
    if (!currentUser || !room || room.status !== 'playing' || leavePenaltyAppliedForMatch) return;
    leavePenaltyAppliedForMatch = true;

    const myKey = currentUser.username.toLowerCase();
    try {
        const uRef = ref(db, `users/${myKey}`);
        const snap = await get(uRef);
        const uData = snap.exists() ? snap.val() : currentUser;
        if (!uData) return;

        const nextPoints = Math.max(0, Number(uData.points || 0) - 5);
        const nextMatches = Number(uData.matches || 0) + 1;
        await update(uRef, { points: nextPoints, matches: nextMatches });
        currentUser = { ...uData, points: nextPoints, matches: nextMatches };
        updateHeaderUI();
    } catch (err) {
        console.error("Gagal memotong poin keluar room:", err);
    }
}

function buildTeamAutoWinPatchIfNeeded(room, remainingMatchEntries) {
    if (!room || room.status !== 'playing' || isRelicHunterMode(room.mode)) return null;

    if (room.mode === 'Team Deathmatch') {
        const teamA = remainingMatchEntries.filter(([, p]) => String(p.team || '').toUpperCase() === 'A');
        const teamB = remainingMatchEntries.filter(([, p]) => String(p.team || '').toUpperCase() === 'B');

        if (teamA.length === 0 && teamB.length > 0) {
            const firstB = teamB[0][1];
            return {
                status: 'finished',
                winnerTeam: 'B',
                winnerUsername: String(firstB.username || '').toUpperCase(),
                winner: 'TIM BIRU'
            };
        }
        if (teamB.length === 0 && teamA.length > 0) {
            const firstA = teamA[0][1];
            return {
                status: 'finished',
                winnerTeam: 'A',
                winnerUsername: String(firstA.username || '').toUpperCase(),
                winner: 'TIM MERAH'
            };
        }
        return null;
    }

    if (remainingMatchEntries.length === 1) {
        const lastWinner = remainingMatchEntries[0][1];
        const winnerUpper = String(lastWinner.username || '').toUpperCase();
        return {
            status: 'finished',
            winner: winnerUpper,
            winnerTeam: lastWinner.team || null,
            winnerUsername: winnerUpper
        };
    }

    return null;
}

function handleAppCloseOrUnload() {
    if (!currentUser) return;
    clearTimeout(window.awayOfflineTimer);
    cleanupRoomVoiceChat(false);
    if (currentRoomData && currentRoomData.status === 'playing') {
        applyLeavePenaltySync(currentRoomData);
    }
    if (!currentUser) return;
    const myKey = currentUser.username.toLowerCase();
    const myUpper = currentUser.username.toUpperCase();
    const roomIdToLeave = currentRoomId;

    remove(ref(db, `online/${myKey}`)).catch(() => {});

    if (roomIdToLeave && currentRoomData) {
        const playersObj = currentRoomData.players || {};
        const matchPlayersObj = currentRoomData.matchPlayers || {};

        const remainingMap = new Map();
        Object.entries(playersObj).forEach(([key, p]) => {
            const k = String(key || '').toLowerCase();
            const u = String(p?.username || '').toUpperCase();
            if (k && k !== myKey && u && u !== myUpper) {
                remainingMap.set(k, { key: k, username: u, order: p.slot ?? p.orderIndex ?? 99 });
            }
        });
        Object.entries(matchPlayersObj).forEach(([key, p]) => {
            const k = String(key || '').toLowerCase();
            const u = String(p?.username || '').toUpperCase();
            if (k && k !== myKey && u && u !== myUpper && !remainingMap.has(k)) {
                remainingMap.set(k, { key: k, username: u, order: p.orderIndex ?? p.slot ?? 99 });
            }
        });

        const remainingPool = Array.from(remainingMap.values()).sort((a, b) => a.order - b.order);

        if (remainingPool.length === 0) {
            deleteRoomCompletely(roomIdToLeave);
        } else {
            const nextHostUpper = String(currentRoomData.host || '').toUpperCase() === myUpper
                ? remainingPool[0].username
                : String(currentRoomData.host || '').toUpperCase();

            const filteredOrder = Array.isArray(currentRoomData.turnOrder)
                ? currentRoomData.turnOrder.map(k => String(k || '').toLowerCase()).filter(k => k && k !== myKey)
                : [];

            const patch = {
                host: nextHostUpper,
                turnOrder: filteredOrder,
                turnIndex: filteredOrder.length > 0 ? ((currentRoomData.turnIndex || 0) % filteredOrder.length) : 0,
                [`players/${myKey}`]: null,
                [`matchPlayers/${myKey}`]: null,
                [`playerRelics/${myKey}`]: null
            };

            if (currentRoomData.status === 'playing') {
                patch[`leftPlayers/${myKey}`] = true;
            }

            const remainingMatchEntries = Object.entries(matchPlayersObj)
                .filter(([key, p]) => {
                    const k = String(key || '').toLowerCase();
                    return k && k !== myKey && p && p.username;
                })
                .sort((a, b) => (a[1].orderIndex ?? 99) - (b[1].orderIndex ?? 99));

            const autoWinPatch = buildTeamAutoWinPatchIfNeeded(currentRoomData, remainingMatchEntries);
            if (autoWinPatch) Object.assign(patch, autoWinPatch);

            update(ref(db, `rooms/${roomIdToLeave}`), patch).catch(() => {});
        }
    }
}

if (!window.voiceFirstTouchUnlockBound) {
    window.voiceFirstTouchUnlockBound = true;
    const unlockWebViewVoiceAudio = async () => {
        await ensureVoiceAudioContext();
        applyVoiceSpeakerToPeers();
    };
    window.addEventListener('pointerdown', unlockWebViewVoiceAudio, { passive: true });
    window.addEventListener('touchstart', unlockWebViewVoiceAudio, { passive: true });
}

if (!window.appUnloadBound) {
    window.appUnloadBound = true;
    window.addEventListener('pagehide', () => {
        pauseLobbyBgmForBackground();
        handleAppCloseOrUnload();
        performAutoLogout("");
    });

    window.addEventListener('beforeunload', () => {
        handleAppCloseOrUnload();
        performAutoLogout("");
    });
}

window.addEventListener('DOMContentLoaded', async () => {
    getOrCreateDeviceId();
    const savedUser = sessionStorage.getItem('wallrush_user') || localStorage.getItem('wallrush_user');
    if (!savedUser) return;

    if (navigator.onLine === false) {
        await performAutoLogout("Perangkat offline. Sesi login dihapus.");
        return;
    }

    const snap = await get(ref(db, `users/${savedUser.toLowerCase()}`));
    if (snap.exists()) loginSuccess(snap.val());
    else await performAutoLogout("");
});

// ============================================================================
// 5. LOBBY, ROOM SYSTEM & INVITE REALTIME
// ============================================================================
const MODE_LABELS = {
    'Duel': 'Duel (1v1)',
    'Deathmatch': 'Deathmatch',
    'Team Deathmatch': 'Team DM (2v2)',
    'Zombie': 'Zombie Survival',
    'Relic Hunter': 'Relic Hunter'
};

window.toggleModeMenu = () => {
    const menu = document.getElementById('floating-mode-menu');
    if (menu) menu.classList.toggle('hidden');
};

window.selectCreateMode = (mode) => {
    selectedCreateMode = mode;
    const labelEl = document.getElementById('selected-mode-label');
    if (labelEl) labelEl.textContent = MODE_LABELS[mode] || mode;

    document.querySelectorAll('.mode-select-btn').forEach(btn => {
        btn.className = "mode-select-btn w-full p-2.5 rounded-xl border border-transparent hover:border-slate-700 bg-slate-800/60 text-left transition";
    });
    const activeBtn = document.getElementById(`mode-btn-${mode}`);
    if (activeBtn) {
        activeBtn.className = "mode-select-btn w-full p-2.5 rounded-xl border border-indigo-500 bg-indigo-500/20 text-left transition";
    }

    const menu = document.getElementById('floating-mode-menu');
    if (menu) menu.classList.add('hidden');
};

document.addEventListener('click', (e) => {
    const menu = document.getElementById('floating-mode-menu');
    const toggleBtn = document.getElementById('btn-toggle-mode-menu');
    if (!menu || !toggleBtn || menu.classList.contains('hidden')) return;
    if (!menu.contains(e.target) && !toggleBtn.contains(e.target)) {
        menu.classList.add('hidden');
    }
});

const createRoomBtn = document.getElementById('btn-create-room');
if (createRoomBtn) {
    createRoomBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        if (!currentUser) return showToast("Sesi login belum aktif, silakan login ulang!", true);
        if (createRoomBtn.dataset.busy === '1') return;
        createRoomBtn.dataset.busy = '1';
        const originalText = createRoomBtn.textContent;
        createRoomBtn.textContent = "Membuat...";

        try {
            const randomRoomNumber = Math.floor(100000 + Math.random() * 900000);
            const roomName = `Room #${randomRoomNumber}`;
            const maxPlayers = selectedCreateMode === 'Duel' ? 2 : 4;
            const newRoomRef = push(ref(db, 'rooms'));
            const roomId = newRoomRef.key;

            const hostPlayerEntry = {
                username: currentUser.username,
                skin: currentUser.equippedSkin || 'classic',
                slot: 0
            };

            if (selectedCreateMode === 'Deathmatch') {
                hostPlayerEntry.dmColorIndex = pickRandomDeathmatchColorIndex([]);
            } else if (selectedCreateMode === 'Duel' || selectedCreateMode === 'Team Deathmatch') {
                hostPlayerEntry.team = 'A';
            }

            await set(newRoomRef, {
                id: roomId,
                name: roomName,
                mode: selectedCreateMode,
                maxPlayers,
                host: currentUser.username,
                status: 'waiting',
                players: { [currentUser.username.toLowerCase()]: hostPlayerEntry }
            });

            await joinRoom(roomId);
        } catch (err) {
            console.error("Gagal membuat room:", err);
            showToast("Gagal membuat room: " + (err.message || "Cek koneksi Firebase"), true);
        } finally {
            createRoomBtn.dataset.busy = '0';
            createRoomBtn.textContent = originalText;
        }
    });
}

function listenLobbyRooms() {
    if (typeof window.lobbyRoomsUnsub === 'function') window.lobbyRoomsUnsub();
    window.lobbyRoomsUnsub = onValue(ref(db, 'rooms'), (snap) => {
        const container = document.getElementById('room-list-container');
        const badge = document.getElementById('room-count-badge');
        if (!container || !badge) return;
        container.innerHTML = '';

        if (!snap.exists()) {
            badge.textContent = '0 Room';
            container.innerHTML = '<div class="text-center py-6 text-slate-500 text-xs">Belum ada room aktif. Buat room sekarang!</div>';
            return;
        }

        const rooms = Object.values(snap.val())
            .filter(r => r && r.status === 'waiting')
            .filter(r => {
                const pCount = r.players ? Object.keys(r.players).length : 0;
                if (pCount === 0 && r.id && !pendingRoomDeleteIds.has(r.id)) {
                    deleteRoomCompletely(r.id);
                    return false;
                }
                return pCount > 0;
            });
        badge.textContent = `${rooms.length} Room`;

        if (rooms.length === 0) {
            container.innerHTML = '<div class="text-center py-6 text-slate-500 text-xs">Semua room sedang bertanding. Buat room baru!</div>';
            return;
        }

        rooms.forEach(room => {
            const pCount = room.players ? Object.keys(room.players).length : 0;
            const div = document.createElement('div');
            div.className = "glass-panel p-3 rounded-xl flex items-center justify-between border border-slate-800 hover:border-indigo-500/40 transition";
            div.innerHTML = `
                <div>
                    <div class="flex items-center gap-2">
                        <span class="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">${room.mode}</span>
                        <h4 class="font-bold text-xs sm:text-sm text-white">${room.name}</h4>
                    </div>
                    <p class="text-[11px] text-slate-400 mt-1">Host: <span class="text-slate-200">${room.host.toUpperCase()}</span> • Pemain: <span class="text-emerald-400 font-bold">${pCount}/${room.maxPlayers}</span></p>
                </div>
                <button type="button" class="join-btn px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-bold text-xs shadow">Gabung</button>
            `;
            div.querySelector('.join-btn').addEventListener('click', () => joinRoom(room.id));
            container.appendChild(div);
        });
    });
}

async function joinRoom(roomId) {
    await ensureVoiceAudioContext();
    applyVoiceSpeakerToPeers();
    const roomRef = ref(db, `rooms/${roomId}`);
    const snap = await get(roomRef);
    if (!snap.exists()) return showToast("Room sudah tidak tersedia!", true);

    const room = snap.val();
    const players = room.players || {};
    const myKey = currentUser.username.toLowerCase();

    if (!players[myKey]) {
        if (room.status !== 'waiting') return showToast("Pertandingan sudah dimulai!", true);
        if (Object.keys(players).length >= room.maxPlayers) return showToast("Room sudah penuh!", true);

        const usedSlots = Object.values(players).map(p => p.slot);
        let freeSlot = 0;
        while (usedSlots.includes(freeSlot)) freeSlot++;

        const newPlayerEntry = {
            username: currentUser.username,
            skin: currentUser.equippedSkin || 'classic',
            slot: freeSlot
        };

        if (room.mode === 'Deathmatch') {
            const usedDmColors = Object.values(players)
                .map(p => p.dmColorIndex)
                .filter(idx => Number.isInteger(idx));
            newPlayerEntry.dmColorIndex = pickRandomDeathmatchColorIndex(usedDmColors);
        } else if (room.mode === 'Duel' || room.mode === 'Team Deathmatch') {
            newPlayerEntry.team = (freeSlot % 2 === 0) ? 'A' : 'B';
        }

        await set(ref(db, `rooms/${roomId}/players/${myKey}`), newPlayerEntry);
    }

        currentRoomId = roomId;
    currentRoomData = { id: roomId, ...room };
    visitedRoomIds.add(roomId);
    attachRoomEmojiListener(roomId);

    update(ref(db, `online/${myKey}`), {
        username: currentUser.username.toUpperCase(),
        online: true,
        status: 'in_room',
        lastActiveAt: Date.now()
    }).catch(() => {});

    attachRoomDisconnectHandlers(roomId, myKey);

    ['lobby', 'ranking', 'shop', 'profile'].forEach(t => {
        document.getElementById(`tab-${t}`).classList.add('hidden');
    });
    document.getElementById('tab-waiting-room').classList.remove('hidden');
    setMainNavHidden(room.status === 'waiting');
    const dockEl = document.getElementById('lobby-online-dock');
    if (dockEl) dockEl.classList.remove('hidden');
    syncLobbyDockMode();
    syncLobbyBgm();
    if (room.status === 'waiting') renderWaitingRoom({ id: roomId, ...room });

    if (!window.connStateUnsub && currentUser) {
        const myKeyForConn = currentUser.username.toLowerCase();
        const onlineRefForConn = ref(db, `online/${myKeyForConn}`);
        window.connStateUnsub = onValue(ref(db, '.info/connected'), (connSnap) => {
            if (!currentUser) return;
            if (connSnap.val() === true && !isMarkedOfflineAway && document.visibilityState === 'visible' && navigator.onLine !== false) {
                update(onlineRefForConn, {
                    username: currentUser.username.toUpperCase(),
                    online: true,
                    status: currentRoomId ? 'in_room' : 'lobby',
                    lastActiveAt: Date.now()
                }).catch(() => {});
            } else if (connSnap.val() === false && navigator.onLine === false) {
                performAutoLogout("Koneksi terputus (offline). Akun otomatis logout.");
            }
        });
    }

    if (roomListenerUnsub) {
        roomListenerUnsub();
        roomListenerUnsub = null;
    }

    roomListenerUnsub = onValue(roomRef, (roomSnap) => {
        const shouldLogoutOffline = () =>
            navigator.onLine === false || isMarkedOfflineAway || document.visibilityState === 'hidden';

        if (!roomSnap.exists()) {
            if (shouldLogoutOffline()) {
                performAutoLogout("Perangkat offline. Akun otomatis logout.");
                return;
            }
            // Jika timer kemenangan sedang berjalan, biarkan selesaikan 3 detik lalu ke lobby
            if (autoReturnLobbyTimer) return;
            const wasEmptyRoom = !currentRoomData
                || (
                    Object.keys(currentRoomData.players || {}).length === 0
                    && Object.keys(currentRoomData.matchPlayers || {}).length === 0
                );
            exitRoomCleanup();
            if (wasEmptyRoom && !isLeavingRoom) {
                showToast("Room telah dihapus karena tidak ada pemain tersisa.", true);
            }
            return;
        }

        const prevHost = String(currentRoomData?.host || '').toUpperCase();
        const latestRoom = { id: roomSnap.key || roomId, ...roomSnap.val() };
        currentRoomData = latestRoom;
        const nextHost = String(latestRoom.host || '').toUpperCase();

        const activeMyKey = currentUser?.username?.toLowerCase();
        const hasAnyPlayersNode = Boolean(latestRoom.players && Object.keys(latestRoom.players).length > 0);
        const hasAnyMatchNode = Boolean(latestRoom.matchPlayers && Object.keys(latestRoom.matchPlayers).length > 0);
        const stillInPlayers = Boolean(activeMyKey && latestRoom.players && latestRoom.players[activeMyKey]);
        const stillInMatch = Boolean(activeMyKey && latestRoom.matchPlayers && latestRoom.matchPlayers[activeMyKey]);

        if (!isLeavingRoom && latestRoom.status !== 'finished' && (hasAnyPlayersNode || hasAnyMatchNode) && !stillInPlayers && !stillInMatch) {
            if (shouldLogoutOffline()) {
                performAutoLogout("Kamu offline. Akun otomatis logout.");
                return;
            }
            showToast("Kamu dikeluarkan dari room karena offline melebihi batas waktu.", true);
            exitRoomCleanup();
            return;
        }

        if (prevHost && nextHost && prevHost !== nextHost) {
            showToast(`Status Host berpindah ke ${nextHost}!`);
        }

        if (latestRoom.status === 'waiting') {
            const myActiveKey = currentUser?.username?.toLowerCase();
            if (!isLeavingRoom && myActiveKey && (!latestRoom.players || !latestRoom.players[myActiveKey])) {
                if (shouldLogoutOffline()) {
                    performAutoLogout("Kamu offline. Akun otomatis logout.");
                    return;
                }
                showToast("Kamu keluar dari waiting room karena status offline.", true);
                exitRoomCleanup();
                return;
            }
            document.getElementById('victory-modal')?.classList.add('hidden');
            ['lobby', 'ranking', 'shop', 'profile'].forEach(t => {
                document.getElementById(`tab-${t}`).classList.add('hidden');
            });
            document.getElementById('tab-waiting-room').classList.remove('hidden');
            if (dockEl) dockEl.classList.remove('hidden');
            syncLobbyDockMode();
            renderWaitingRoom(latestRoom);
        } else if (latestRoom.status === 'playing' || latestRoom.status === 'finished') {
            startOrUpdateMatchScreen(latestRoom);
        }
    });
}

function renderWaitingRoom(room) {
    setMainNavHidden(true);
    document.getElementById('wr-mode-badge').textContent = room.mode;
    document.getElementById('wr-room-title').textContent = room.name;

    const playersList = Object.values(room.players || {}).filter(Boolean).sort((a, b) => a.slot - b.slot);
    document.getElementById('wr-player-count').textContent = `${playersList.length}/${room.maxPlayers}`;

    const listContainer = document.getElementById('wr-players-list');
    listContainer.innerHTML = '';

    for (let i = 0; i < room.maxPlayers; i++) {
        const p = playersList.find(pl => pl.slot === i);
        const card = document.createElement('div');
        if (p) {
            const teamUpper = p.team ? String(p.team).toUpperCase() : '';
            const teamName = getTeamDisplayName(teamUpper, room.mode);
            const teamTag = room.mode === 'Team Deathmatch' && teamName
                ? `<span class="text-[10px] px-1.5 py-0.5 rounded ${teamUpper === 'A' ? 'bg-rose-500/20 text-rose-400' : 'bg-sky-500/20 text-sky-400'}">${teamName}</span>`
                : '';
            const isHostPlayer = p.username.toUpperCase() === room.host.toUpperCase();
            card.className = "bg-slate-900/90 border border-slate-700 p-3 rounded-xl flex items-center";
            card.innerHTML = `
                <div class="overflow-hidden">
                    <div class="font-bold text-xs truncate flex items-center gap-1.5">
                        ${isHostPlayer ? '<i class="fas fa-crown text-amber-400 text-[10px] shrink-0"></i>' : ''}
                        <span class="truncate">${p.username.toUpperCase()}</span>
                    </div>
                    ${teamTag ? `<div class="mt-0.5">${teamTag}</div>` : ''}
                </div>
            `;
        } else {
            card.className = "bg-slate-900/40 border border-dashed border-slate-700 p-3 rounded-xl flex items-center justify-center text-xs text-slate-500";
            card.textContent = `Slot Kosong`;
        }
        listContainer.appendChild(card);
    }

    const isHost = room.host.toUpperCase() === currentUser.username.toUpperCase();
    const isRelic = isRelicHunterMode(room.mode);
    document.getElementById('wr-host-controls').classList.toggle('hidden', !isHost);
    document.getElementById('wr-guest-msg').classList.toggle('hidden', isHost || isRelic);
}

let isLeavingRoom = false;

async function leaveCurrentRoomSafely() {
    if (!currentRoomId || !currentUser || isLeavingRoom) return;
    isLeavingRoom = true;
    stopRelicRadarLoop();

    const roomIdToLeave = currentRoomId;
    const myKey = currentUser.username.toLowerCase();
    const myUpper = currentUser.username.toUpperCase();

    try {
        const snap = await get(ref(db, `rooms/${roomIdToLeave}`));
        if (snap.exists()) {
            const room = snap.val();
            if (room.status === 'playing') await applyLeavePenaltyAsync(room);

            const playersObj = room.players || {};
            const matchPlayersObj = room.matchPlayers || {};
            const remainingMap = new Map();

            Object.entries(playersObj).forEach(([key, p]) => {
                const normKey = String(key || '').toLowerCase();
                const uname = String(p?.username || '').toUpperCase();
                if (normKey && normKey !== myKey && uname && uname !== myUpper) {
                    remainingMap.set(normKey, { key: normKey, username: uname, order: p.slot ?? p.orderIndex ?? 99 });
                }
            });

            Object.entries(matchPlayersObj).forEach(([key, p]) => {
                const normKey = String(key || '').toLowerCase();
                const uname = String(p?.username || '').toUpperCase();
                if (normKey && normKey !== myKey && uname && uname !== myUpper && !remainingMap.has(normKey)) {
                    remainingMap.set(normKey, { key: normKey, username: uname, order: p.orderIndex ?? p.slot ?? 99 });
                }
            });

            const remainingPool = Array.from(remainingMap.values()).sort((a, b) => a.order - b.order);

            if (remainingPool.length === 0) {
                await deleteRoomCompletely(roomIdToLeave);
            } else {
                const isCurrentHost = String(room.host || '').toUpperCase() === myUpper;
                const nextHostUpper = isCurrentHost ? remainingPool[0].username : String(room.host || '').toUpperCase();

                const filteredOrder = Array.isArray(room.turnOrder)
                    ? room.turnOrder.map(k => String(k || '').toLowerCase()).filter(k => k && k !== myKey)
                    : [];

                const roomPatch = {
                    host: nextHostUpper,
                    turnOrder: filteredOrder,
                    turnIndex: filteredOrder.length > 0 ? ((room.turnIndex || 0) % filteredOrder.length) : 0,
                    [`players/${myKey}`]: null,
                    [`matchPlayers/${myKey}`]: null,
                    [`playerRelics/${myKey}`]: null
                };

                if (room.status === 'playing') {
                    roomPatch[`leftPlayers/${myKey}`] = true;
                }

                const remainingMatchEntries = Object.entries(matchPlayersObj)
                    .filter(([key, p]) => {
                        const k = String(key || '').toLowerCase();
                        return k && k !== myKey && p && p.username;
                    })
                    .sort((a, b) => (a[1].orderIndex ?? 99) - (b[1].orderIndex ?? 99));

                const autoWinPatch = buildTeamAutoWinPatchIfNeeded(room, remainingMatchEntries);
                if (autoWinPatch) Object.assign(roomPatch, autoWinPatch);

                await update(ref(db, `rooms/${roomIdToLeave}`), roomPatch);
            }
        }
    } catch (err) {
        console.error("Gagal memproses keluar room:", err);
    } finally {
        const offlineAfterLeave =
            navigator.onLine === false || isMarkedOfflineAway || document.visibilityState === 'hidden';
        isLeavingRoom = false;
        if (offlineAfterLeave) {
            performAutoLogout("Perangkat offline. Akun otomatis logout.");
        } else {
            exitRoomCleanup();
        }
    }
}

document.getElementById('btn-leave-room').addEventListener('click', async () => {
    await leaveCurrentRoomSafely();
});

let activeRoomDisconnectRefs = [];

function clearRoomDisconnectHandlers() {
    activeRoomDisconnectRefs.forEach((dRef) => {
        try { dRef.cancel(); } catch (err) {}
    });
    activeRoomDisconnectRefs = [];
}

function attachRoomDisconnectHandlers(roomId, playerKey) {
    clearRoomDisconnectHandlers();
    if (!roomId || !playerKey) return;

    const pDisconnect = onDisconnect(ref(db, `rooms/${roomId}/players/${playerKey}`));
    const mpDisconnect = onDisconnect(ref(db, `rooms/${roomId}/matchPlayers/${playerKey}`));
    const prDisconnect = onDisconnect(ref(db, `rooms/${roomId}/playerRelics/${playerKey}`));
    const vsDisconnect = onDisconnect(ref(db, `rooms/${roomId}/voiceStatus/${playerKey}`));

    pDisconnect.remove().catch(() => {});
    mpDisconnect.remove().catch(() => {});
    prDisconnect.remove().catch(() => {});
    vsDisconnect.remove().catch(() => {});
    activeRoomDisconnectRefs = [pDisconnect, mpDisconnect, prDisconnect, vsDisconnect];
}

function exitRoomCleanup() {
    stopAfkTimer();
    stopRelicRadarLoop();
    stopZombieLoop();
    stopRoomBgm();
    detachRoomEmojiListener();
    cleanupRoomVoiceChat(true);
    clearVictoryReturnTimers();

    scheduledFinishSessionKey = null;
    playedFinishAudioSessionKey = null;
    rewardClaimed = false;
    claimedMatchId = null;
    leavePenaltyAppliedForMatch = false;
    isLeavingRoom = false;
    isRelicMoveBusy = false;

    clearRoomDisconnectHandlers();
    if (typeof window.connStateUnsub === 'function') {
        window.connStateUnsub();
        window.connStateUnsub = null;
    }
    if (typeof roomListenerUnsub === 'function') {
        roomListenerUnsub();
        roomListenerUnsub = null;
    }

    const prevRoomId = currentRoomId;
    if (prevRoomId) visitedRoomIds.delete(prevRoomId);

    currentRoomId = null;
    currentRoomData = null;
    lockedArenaDim = null;
    lastLayoutViewportKey = '';

    document.getElementById('relic-hunter-panel')?.remove();
    document.getElementById('victory-modal')?.classList.add('hidden');
    document.getElementById('game-screen')?.classList.add('hidden');
    document.getElementById('main-app')?.classList.remove('hidden');
    syncZombieCssTorches(false);
    setMainNavHidden(false);
    switchMainTab('lobby');
    syncLobbyBgm();

    if (currentUser) {
        update(ref(db, `online/${currentUser.username.toLowerCase()}`), {
            username: currentUser.username.toUpperCase(),
            online: true,
            status: 'lobby',
            lastActiveAt: Date.now()
        }).catch(() => {});
    }
}

let latestOnlineUsers = [];

function syncLobbyDockMode() {
    const titleEl = document.getElementById('lobby-dock-title');
    if (!titleEl) return;

    if (currentRoomId) {
        titleEl.innerHTML = `<i class="fas fa-user-plus text-emerald-400"></i> Undang Pemain Online`;
    } else {
        titleEl.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-400 inline-block"></span> Pemain Online`;
    }
    renderLobbyDockUsers();
}

let activeRoomPlayerKeys = new Set();

function isUserInAnyRoom(username) {
    const key = String(username || '').toLowerCase();
    return Boolean(key && activeRoomPlayerKeys.has(key));
}

function renderLobbyDockUsers() {
    const lobbyContainer = document.getElementById('lobby-standby-users');
    const onlineBadge = document.getElementById('lobby-online-count');
    if (!lobbyContainer) return;

    lobbyContainer.innerHTML = '';

    if (!currentUser || latestOnlineUsers.length === 0) {
        if (onlineBadge) onlineBadge.textContent = '0 Online';
        lobbyContainer.innerHTML = '<p class="text-xs text-slate-500">Tidak ada pemain lain yang online.</p>';
        return;
    }

    if (onlineBadge) onlineBadge.textContent = `${latestOnlineUsers.length} Online`;

    latestOnlineUsers.forEach(u => {
        const targetUpper = u.username.toUpperCase();
        const targetKey = targetUpper.toLowerCase();
        const inAnyRoom = isUserInAnyRoom(targetUpper) || u.status === 'in_room';
        const row = document.createElement('div');
        row.className = "flex items-center justify-between bg-slate-900/70 px-3 py-2 rounded-xl border border-slate-800";

        if (currentRoomId) {
            row.innerHTML = `
                <div class="flex items-center gap-2">
                    <span class="w-2 h-2 rounded-full ${inAnyRoom ? 'bg-amber-400' : 'bg-emerald-400'}"></span>
                    <span class="text-xs font-bold text-white">${targetUpper}</span>
                </div>
                ${
                    inAnyRoom
                        ? '<span class="text-[10px] px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-300 font-semibold">Di dalam room</span>'
                        : '<button type="button" class="inv-btn px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-[11px] font-bold">Invite</button>'
                }
            `;
            const invBtn = row.querySelector('.inv-btn');
            if (invBtn) {
                invBtn.addEventListener('click', async () => {
                    if (!currentRoomId || !currentRoomData) {
                        return showToast("Masuk ke room terlebih dahulu untuk mengirim invite!", true);
                    }
                    await set(ref(db, `invites/${targetKey}`), {
                        from: currentUser.username.toUpperCase(),
                        roomId: currentRoomId,
                        roomName: currentRoomData.name,
                        mode: currentRoomData.mode
                    });
                    showToast(`Undangan terkirim ke ${targetUpper}!`);
                });
            }
        } else {
            const statusText = inAnyRoom ? 'Di dalam room' : 'Online';
            row.innerHTML = `
                <div class="flex items-center gap-2">
                    <span class="w-2 h-2 rounded-full ${inAnyRoom ? 'bg-amber-400' : 'bg-emerald-400'}"></span>
                    <span class="text-xs font-bold text-white">${targetUpper}</span>
                </div>
                <span class="text-[10px] px-2 py-0.5 rounded ${inAnyRoom ? 'bg-amber-500/15 text-amber-300' : 'bg-emerald-500/15 text-emerald-400'} font-semibold">${statusText}</span>
            `;
        }

        lobbyContainer.appendChild(row);
    });
}

let latestOnlinePresenceMap = {};
let latestRoomsSnapshotMap = {};

const pendingRoomDeleteIds = new Set();

async function deleteRoomCompletely(roomId) {
    const cleanId = String(roomId || '').trim();
    if (!cleanId || pendingRoomDeleteIds.has(cleanId)) return;
    pendingRoomDeleteIds.add(cleanId);

    try {
        await remove(ref(db, `rooms/${cleanId}`)).catch(() => {});
        await Promise.all([
            remove(ref(db, `rooms/${cleanId}/voiceSignaling`)).catch(() => {}),
            remove(ref(db, `rooms/${cleanId}/voiceStatus`)).catch(() => {})
        ]);
    } catch (e) {
    } finally {
        setTimeout(() => pendingRoomDeleteIds.delete(cleanId), 4000);
    }
}

function cleanupEmptyRoomIfNeeded(roomId, roomData) {
    if (!roomId || !roomData) return false;
    const hasPlayers = Object.keys(roomData.players || {}).length > 0;
    const hasMatchPlayers = Object.keys(roomData.matchPlayers || {}).length > 0;

    if (!hasPlayers && !hasMatchPlayers) {
        deleteRoomCompletely(roomId);
        return true;
    }
    return false;
}

async function sweepOrphanRoomsOnce() {
    try {
        const snap = await get(ref(db, 'rooms'));
        if (!snap.exists()) return;
        Object.entries(snap.val()).forEach(([roomId, room]) => {
            if (!room) return;
            cleanupEmptyRoomIfNeeded(roomId, room);
        });
    } catch (err) {
        console.error("Gagal menyapu room yatim:", err);
    }
}

let offlineRoomSweepTimer = null;

function isPlayerPresenceOnline(pKey, pObj, nowMs = Date.now()) {
    const k = String(pKey || pObj?.username || '').toLowerCase();
    if (!k) return false;
    const pres = latestOnlinePresenceMap[k];
    if (!pres || pres.online === false) return false;
    const lastActive = Number(pres.lastActiveAt || 0);
    const offlineTimeoutMs = 50000;
    return lastActive > 0 && (nowMs - lastActive) <= offlineTimeoutMs;
}

function pruneOfflinePlayersInRooms(nowMs = Date.now()) {
    if (!currentUser) return;
    const myKey = currentUser.username.toLowerCase();
    const nextInRoom = new Set();

    Object.entries(latestRoomsSnapshotMap || {}).forEach(([roomId, room]) => {
        if (!room || pendingRoomDeleteIds.has(roomId)) return;

        if (room.status === 'waiting') {
            const entries = Object.entries(room.players || {}).filter(([, p]) => Boolean(p && p.username));
            const onlineEntries = entries.filter(([k, p]) => isPlayerPresenceOnline(k, p, nowMs));
            const offlineEntries = entries.filter(([k, p]) => !isPlayerPresenceOnline(k, p, nowMs));

            if (offlineEntries.length > 0) {
                const canProcessRemoval =
                    currentRoomId === roomId ||
                    (onlineEntries.length > 0 && onlineEntries[0][0] === myKey) ||
                    (onlineEntries.length === 0 && String(room.host || '').toLowerCase() === myKey);

                if (canProcessRemoval) {
                    const patch = {};
                    offlineEntries.forEach(([k]) => {
                        patch[`players/${k}`] = null;
                        patch[`matchPlayers/${k}`] = null;
                        patch[`playerRelics/${k}`] = null;
                        patch[`voiceStatus/${k}`] = null;
                    });

                    if (onlineEntries.length > 0) {
                        const remainingSorted = onlineEntries
                            .map(([, p]) => p)
                            .sort((a, b) => (a.slot ?? 99) - (b.slot ?? 99));
                        const currHostUpper = String(room.host || '').toUpperCase();
                        const stillHasHost = remainingSorted.some(
                            p => String(p.username || '').toUpperCase() === currHostUpper
                        );
                        if (!stillHasHost && remainingSorted[0]?.username) {
                            patch.host = String(remainingSorted[0].username).toUpperCase();
                        }
                        update(ref(db, `rooms/${roomId}`), patch).catch(() => {});
                    } else if (!pendingRoomDeleteIds.has(roomId)) {
                        deleteRoomCompletely(roomId);
                        return;
                    }
                }
            } else if (entries.length === 0 && !pendingRoomDeleteIds.has(roomId)) {
                deleteRoomCompletely(roomId);
                return;
            }
        } else if (room.status === 'playing') {
            const matchMap = new Map();
            Object.entries(room.matchPlayers || {}).forEach(([k, p]) => {
                if (p && p.username) matchMap.set(String(k).toLowerCase(), p);
            });
            Object.entries(room.players || {}).forEach(([k, p]) => {
                const normK = String(k || '').toLowerCase();
                if (p && p.username && !matchMap.has(normK)) matchMap.set(normK, p);
            });

            const allEntries = Array.from(matchMap.entries());
            const onlineEntries = allEntries.filter(([k, p]) => isPlayerPresenceOnline(k, p, nowMs));
            const offlineEntries = allEntries.filter(([k, p]) => !isPlayerPresenceOnline(k, p, nowMs));

            if (onlineEntries.length === 0 && allEntries.length > 0) {
                const canDeleteAbandoned =
                    currentRoomId === roomId ||
                    offlineEntries[0]?.[0] === myKey ||
                    String(room.host || '').toLowerCase() === myKey;
                if (canDeleteAbandoned && !pendingRoomDeleteIds.has(roomId)) {
                    deleteRoomCompletely(roomId);
                    return;
                }
            } else if (offlineEntries.length > 0 && onlineEntries.length > 0) {
                const canPrunePlaying =
                    currentRoomId === roomId || onlineEntries[0][0] === myKey;
                if (canPrunePlaying) {
                    const patch = {};
                    offlineEntries.forEach(([k]) => {
                        patch[`players/${k}`] = null;
                        patch[`matchPlayers/${k}`] = null;
                        patch[`playerRelics/${k}`] = null;
                        patch[`voiceStatus/${k}`] = null;
                    });
                    const remainingMatchEntries = onlineEntries.sort(
                        (a, b) => (a[1].orderIndex ?? a[1].slot ?? 99) - (b[1].orderIndex ?? b[1].slot ?? 99)
                    );
                    const autoWinPatch = buildTeamAutoWinPatchIfNeeded(room, remainingMatchEntries);
                    if (autoWinPatch) Object.assign(patch, autoWinPatch);
                    update(ref(db, `rooms/${roomId}`), patch).catch(() => {});
                }
            }
        }

        if (!autoReturnLobbyTimer) {
            cleanupEmptyRoomIfNeeded(roomId, room);
        }

        if (room.status === 'finished') return;
        if (room.players) {
            Object.entries(room.players).forEach(([k, p]) => {
                if (!p || !p.username) return;
                if (!isPlayerPresenceOnline(k, p, nowMs)) return;
                nextInRoom.add(String(k).toLowerCase());
                nextInRoom.add(String(p.username).toLowerCase());
            });
        }
        if (room.matchPlayers) {
            Object.entries(room.matchPlayers).forEach(([k, p]) => {
                if (!p || !p.username) return;
                if (!isPlayerPresenceOnline(k, p, nowMs)) return;
                nextInRoom.add(String(k).toLowerCase());
                nextInRoom.add(String(p.username).toLowerCase());
            });
        }
    });

    activeRoomPlayerKeys = nextInRoom;
    renderLobbyDockUsers();
}

function listenOnlinePlayers() {
    if (typeof window.onlineRoomsSnapUnsub === 'function') window.onlineRoomsSnapUnsub();
    if (typeof window.onlinePresenceUnsub === 'function') window.onlinePresenceUnsub();

    window.onlineRoomsSnapUnsub = onValue(ref(db, 'rooms'), (roomSnap) => {
        latestRoomsSnapshotMap = roomSnap.exists() ? roomSnap.val() : {};
        pruneOfflinePlayersInRooms(Date.now());
    });

    window.onlinePresenceUnsub = onValue(ref(db, 'online'), (snap) => {
        latestOnlinePresenceMap = snap.exists() ? snap.val() : {};
        if (!currentUser) return;

        const myUpper = currentUser.username.toUpperCase();
        const now = Date.now();
        const offlineTimeoutMs = 50000;
        const mergedUsers = new Map();

        if (snap.exists()) {
            Object.values(snap.val()).forEach((u) => {
                if (!u || !u.username || u.online === false) return;
                const uname = String(u.username).toUpperCase();
                if (uname === myUpper) return;
                const lastActive = Number(u.lastActiveAt || 0);
                if (lastActive <= 0 || (now - lastActive) > offlineTimeoutMs) return;

                mergedUsers.set(uname.toLowerCase(), {
                    username: uname,
                    online: true,
                    status: u.status || 'lobby',
                    lastActiveAt: lastActive
                });
            });
        }

        latestOnlineUsers = Array.from(mergedUsers.values());
        pruneOfflinePlayersInRooms(now);
    });

    clearInterval(offlineRoomSweepTimer);
    offlineRoomSweepTimer = setInterval(() => {
        if (!currentUser) return;
        const now = Date.now();
        const offlineTimeoutMs = 50000;
        const myUpper = currentUser.username.toUpperCase();
        const mergedUsers = new Map();

        Object.values(latestOnlinePresenceMap || {}).forEach((u) => {
            if (!u || !u.username || u.online === false) return;
            const uname = String(u.username).toUpperCase();
            if (uname === myUpper) return;
            const lastActive = Number(u.lastActiveAt || 0);
            if (lastActive <= 0 || (now - lastActive) > offlineTimeoutMs) return;

            mergedUsers.set(uname.toLowerCase(), {
                username: uname,
                online: true,
                status: u.status || 'lobby',
                lastActiveAt: lastActive
            });
        });

        latestOnlineUsers = Array.from(mergedUsers.values());
        pruneOfflinePlayersInRooms(now);
    }, 5000);
}

function listenInvites() {
    if (!currentUser) return;
    if (typeof window.inviteListenerUnsub === 'function') window.inviteListenerUnsub();
    const myInviteRef = ref(db, `invites/${currentUser.username.toLowerCase()}`);
    window.inviteListenerUnsub = onValue(myInviteRef, (snap) => {
        if (!snap.exists()) return;
        pendingInvite = snap.val();
        document.getElementById('invite-text').textContent = 
            `${pendingInvite.from.toUpperCase()} mengundangmu ke "${pendingInvite.roomName}" (${pendingInvite.mode})`;
        document.getElementById('invite-popup').classList.remove('hidden');
    });
}

document.getElementById('btn-decline-invite').addEventListener('click', async () => {
    document.getElementById('invite-popup').classList.add('hidden');
    await remove(ref(db, `invites/${currentUser.username.toLowerCase()}`));
    pendingInvite = null;
});

document.getElementById('btn-accept-invite').addEventListener('click', async () => {
    document.getElementById('invite-popup').classList.add('hidden');
    await remove(ref(db, `invites/${currentUser.username.toLowerCase()}`));
    if (pendingInvite) {
        joinRoom(pendingInvite.roomId);
        pendingInvite = null;
    }
});

// ============================================================================
// 6. RANKING, SHOP & PROFILE
// ============================================================================
async function loadLeaderboard() {
    const snap = await get(ref(db, 'users'));
    const list = document.getElementById('ranking-list');
    list.innerHTML = '';
    if (!snap.exists()) return;

    const users = Object.values(snap.val()).sort((a, b) => (b.points || 0) - (a.points || 0)).slice(0, 20);
    users.forEach((u, idx) => {
        const isTopThree = idx < 3;
        const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
        const rankDisplay = isTopThree
            ? `<span class="inline-flex items-center justify-center text-3xl leading-none select-none">${medal}</span>`
            : `<span class="font-black text-sm text-slate-300">${medal}</span>`;
        const row = document.createElement('div');
        row.className = `grid grid-cols-12 items-center p-3 rounded-xl border ${
            u.username.toUpperCase() === currentUser.username.toUpperCase() ? 'bg-indigo-950/60 border-indigo-500' : 'bg-slate-900/70 border-slate-800'
        }`;
        row.innerHTML = `
            <div class="col-span-3 flex items-center justify-center">${rankDisplay}</div>
            <div class="col-span-6 min-w-0 pr-2">
                <div class="font-bold text-sm truncate">${u.username.toUpperCase()}</div>
                <div class="text-[11px] text-slate-400 truncate">${formatCompactNumber(u.wins || 0)} Menang • ${formatCompactNumber(u.matches || 0)} Main</div>
            </div>
            <div class="col-span-3 text-right font-extrabold text-amber-400 text-sm">${formatCompactNumber(u.points || 0)}</div>
        `;
        list.appendChild(row);
    });
}

function getUserSkillInventory(userObj) {
    const inv = userObj && typeof userObj.zombieSkills === 'object' && userObj.zombieSkills !== null
        ? userObj.zombieSkills
        : {};
    return {
        invisibility: Math.max(0, Number(inv.invisibility || 0)),
        immortal: Math.max(0, Number(inv.immortal || 0)),
        blind: Math.max(0, Number(inv.blind || 0)),
        detector: Math.max(0, Number(inv.detector || 0))
    };
}

function renderShop() {
    const grid = document.getElementById('shop-items-grid');
    if (!grid || !currentUser) return;
    syncShopSubTabVisual();
    grid.innerHTML = '';

    if (activeShopSubTab === 'skill') {
        const skillInv = getUserSkillInventory(currentUser);
        ZOMBIE_SHOP_SKILLS.forEach(skill => {
            const qtyOwned = skillInv[skill.id] || 0;
            const isHumanSkill = skill.roleLabel === 'Skill Human';
            const card = document.createElement('div');
            card.className = "bg-slate-900/90 border border-slate-800 rounded-2xl p-3.5 flex flex-col items-center text-center";
            card.innerHTML = `
                <span class="text-[9px] font-extrabold uppercase px-2 py-0.5 rounded mb-1.5 ${
                    isHumanSkill ? 'bg-sky-500/20 text-sky-300' : 'bg-rose-500/20 text-rose-300'
                }">${skill.roleLabel}</span>
                <div class="mb-2 flex items-center justify-center text-3xl leading-none select-none">${skill.icon}</div>
                <div class="font-bold text-sm mb-0.5">${skill.name}</div>
                <div class="text-[10px] text-slate-400 mb-1.5 leading-snug">${skill.desc}</div>
                <div class="text-[11px] text-emerald-400 font-bold mb-1">Dimiliki: ${formatCompactNumber(qtyOwned)}</div>
                <div class="text-xs text-amber-400 font-semibold mb-2.5 inline-flex items-center justify-center gap-1"><i class="fas fa-coins text-[11px]"></i><span>${formatPriceLabel(skill.price)}</span></div>
                <button type="button" class="w-full py-2 rounded-xl text-xs font-extrabold transition bg-amber-500 hover:bg-amber-400 text-slate-950">Beli</button>
            `;
            card.querySelector('button').addEventListener('click', async () => {
                const userRef = ref(db, `users/${currentUser.username.toLowerCase()}`);
                const snap = await get(userRef);
                const latest = snap.exists() ? snap.val() : currentUser;
                const latestCoins = Number(latest.coins || 0);
                const latestInv = getUserSkillInventory(latest);
                if (latestCoins < skill.price) return showToast("Koin tidak cukup! Butuh 1000 Koin.", true);
                const nextInv = { ...latestInv, [skill.id]: (latestInv[skill.id] || 0) + 1 };
                await update(userRef, { coins: latestCoins - skill.price, zombieSkills: nextInv });
                currentUser = { ...latest, coins: latestCoins - skill.price, zombieSkills: nextInv };
                updateHeaderUI();
                showToast(`Berhasil membeli 1 skill ${skill.name}!`);
                renderShop();
            });
            grid.appendChild(card);
        });
        return;
    }

    const owned = Array.isArray(currentUser.ownedSkins) ? currentUser.ownedSkins : [];
    SHOP_ITEMS.forEach(item => {
        const isOwned = owned.includes(item.id);
        const card = document.createElement('div');
        card.className = "bg-slate-900/90 border border-slate-800 rounded-2xl p-4 flex flex-col items-center text-center";
        card.innerHTML = `
            <div class="mb-2.5 flex items-center justify-center text-4xl leading-none select-none">${item.icon}</div>
            <div class="font-bold text-sm mb-1">${item.name}</div>
            <div class="text-xs text-amber-400 font-semibold mb-3 inline-flex items-center justify-center gap-1"><i class="fas fa-coins text-[11px]"></i><span>${formatPriceLabel(item.price)}</span></div>
            <button ${isOwned ? 'disabled' : ''} class="w-full py-2 rounded-xl text-xs font-extrabold transition ${
                isOwned ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/40 cursor-default' : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
            }">${isOwned ? 'Sudah Dibeli' : 'Beli'}</button>
        `;
        if (!isOwned) {
            card.querySelector('button').addEventListener('click', async () => {
                const userRef = ref(db, `users/${currentUser.username.toLowerCase()}`);
                const snap = await get(userRef);
                const latest = snap.exists() ? snap.val() : currentUser;
                const latestCoins = Number(latest.coins || 0);
                const latestOwned = Array.isArray(latest.ownedSkins) ? latest.ownedSkins : [];
                if (latestOwned.includes(item.id)) return renderShop();
                if (latestCoins < item.price) return showToast("Koin tidak cukup!", true);
                await update(userRef, { coins: latestCoins - item.price, ownedSkins: [...latestOwned, item.id] });
                showToast(`Berhasil membeli ${item.name}! Aktifkan di Profile.`);
                renderShop();
            });
        }
        grid.appendChild(card);
    });
}

function renderProfile() {
    const owned = Array.isArray(currentUser.ownedSkins) ? currentUser.ownedSkins : [];
    const equippedId = currentUser.equippedSkin || 'default';
    const activeSkin = equippedId !== 'default' && owned.includes(equippedId)
        ? SHOP_ITEMS.find(s => s.id === equippedId) || null
        : null;
    const avatar = document.getElementById('profile-avatar');
    applyRankBadgeToElement(avatar, currentUser.rankPosition, 'text-5xl', 'text-2xl font-black');

    document.getElementById('profile-username').textContent = currentUser.username.toUpperCase();
    document.getElementById('profile-pin').textContent = currentUser.pin;
    document.getElementById('stat-wins').textContent = formatCompactNumber(currentUser.wins || 0);
    document.getElementById('stat-matches').textContent = formatCompactNumber(currentUser.matches || 0);
    document.getElementById('stat-points').textContent = formatCompactNumber(currentUser.points || 0);

    syncCurrentUserRankBadge();

    const skinSlot = document.getElementById('profile-skin-slot');
    let skinBox = document.getElementById('profile-skin-selector');
    if (!skinBox) {
        skinBox = document.createElement('div');
        skinBox.id = 'profile-skin-selector';
        skinBox.className = "pt-3 border-t border-slate-800 text-left flex-1 min-h-0 flex flex-col";
        if (skinSlot) {
            skinSlot.appendChild(skinBox);
        } else {
            const logoutBtn = document.getElementById('btn-logout');
            logoutBtn.parentNode.insertBefore(skinBox, logoutBtn);
        }
    }

    const isDefaultEquipped = !activeSkin;
    const ownedItems = SHOP_ITEMS.filter((item) => owned.includes(item.id));
    const skinRowsHtml = ownedItems.map((item) => {
        const isEquipped = activeSkin && activeSkin.id === item.id;
        return `
            <div class="flex items-center justify-between bg-slate-900/80 border border-slate-800 rounded-xl px-3 py-2">
                <div class="flex items-center gap-2">
                    <span class="text-base leading-none">${item.icon}</span>
                    <span class="text-xs font-bold text-white">${item.name}</span>
                </div>
                <button type="button" data-equip-skin="${item.id}" class="equip-skin-btn px-3 py-1 rounded-lg text-xs font-extrabold transition ${
                    isEquipped ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/40' : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                }">${isEquipped ? 'Dipakai' : 'Pakai'}</button>
            </div>
        `;
    }).join('');

    skinBox.innerHTML = `
        <div class="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2 shrink-0">Skin Pemain</div>
        <div class="space-y-2 flex-1 min-h-0 overflow-y-auto pr-1" style="touch-action: pan-y;">
            <div class="flex items-center justify-between bg-slate-900/80 border border-slate-800 rounded-xl px-3 py-2">
                <div class="flex items-center gap-2">
                    <span class="w-4 h-4 rounded-full border border-white/30" style="background:linear-gradient(135deg,#ef4444,#eab308,#22c55e,#3b82f6)"></span>
                    <span class="text-xs font-bold text-white">Default Room</span>
                </div>
                <button type="button" id="btn-equip-default" class="px-3 py-1 rounded-lg text-xs font-extrabold transition ${
                    isDefaultEquipped ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/40' : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                }">${isDefaultEquipped ? 'Dipakai' : 'Pakai'}</button>
            </div>
            ${skinRowsHtml}
        </div>
    `;

    const applySkinSelection = async (skinId, labelText) => {
        const userRef = ref(db, `users/${currentUser.username.toLowerCase()}`);
        await update(userRef, { equippedSkin: skinId });
        currentUser = { ...currentUser, equippedSkin: skinId };
        if (currentRoomId) {
            await update(ref(db, `rooms/${currentRoomId}/players/${currentUser.username.toLowerCase()}`), { skin: skinId }).catch(() => {});
        }
        showToast(`${labelText} dipakai!`);
        renderProfile();
    };

    const equipDefaultBtn = document.getElementById('btn-equip-default');
    if (equipDefaultBtn && !isDefaultEquipped) {
        equipDefaultBtn.addEventListener('click', () => applySkinSelection('default', 'Skin Default Room'));
    }

    skinBox.querySelectorAll('.equip-skin-btn').forEach((btn) => {
        const targetId = btn.getAttribute('data-equip-skin');
        const skinItem = SHOP_ITEMS.find(s => s.id === targetId);
        if (!skinItem || !owned.includes(targetId)) return;
        if (activeSkin && activeSkin.id === targetId) return;
        btn.addEventListener('click', () => applySkinSelection(targetId, `Skin ${skinItem.name}`));
    });
}

// ============================================================================
// 7. INISIALISASI PERTANDINGAN & ALGORITMA WALLRUSH (9x9 + BFS PATHFINDING)
// ============================================================================
function countOpenNeighbors(r, c, walls) {
    const dirs = [{ dr: -1, dc: 0 }, { dr: 1, dc: 0 }, { dr: 0, dc: -1 }, { dr: 0, dc: 1 }];
    let openCount = 0;
    for (const d of dirs) {
        const nr = r + d.dr;
        const nc = c + d.dc;
        if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;
        if (!isBlockedByWall(r, c, nr, nc, walls)) openCount++;
    }
    return openCount;
}

function createsDeadEndPocket(wr, wc, orientation, walls) {
    const testWalls = [...walls, { r: wr, c: wc, orientation }];
    const affectedCells = orientation === 'H'
        ? [{ r: wr, c: wc }, { r: wr, c: wc + 1 }, { r: wr + 1, c: wc }, { r: wr + 1, c: wc + 1 }]
        : [{ r: wr, c: wc }, { r: wr + 1, c: wc }, { r: wr, c: wc + 1 }, { r: wr + 1, c: wc + 1 }];

    for (const cell of affectedCells) {
        if (cell.r < 0 || cell.r >= GRID_SIZE || cell.c < 0 || cell.c >= GRID_SIZE) continue;
        if (countOpenNeighbors(cell.r, cell.c, testWalls) <= 1) return true;
    }
    return false;
}

function generateRandomZombieMazeWalls(startPositions) {
    const walls = [];
    const orientations = ['H', 'V'];
    const dummyPlayers = {};
    startPositions.forEach((pos, idx) => {
        dummyPlayers[`p${idx}`] = { username: `P${idx}`, r: pos.r, c: pos.c };
    });

    for (let attempt = 0; attempt < 550 && walls.length < 34; attempt++) {
        const wr = Math.floor(Math.random() * (GRID_SIZE - 1));
        const wc = Math.floor(Math.random() * (GRID_SIZE - 1));
        const ori = orientations[Math.floor(Math.random() * orientations.length)];

        const nearTorch = ZOMBIE_TORCH_COORDS.some(t => Math.abs(t.r - wr) <= 1 && Math.abs(t.c - wc) <= 1);
        if (nearTorch && Math.random() < 0.75) continue;
        if (!isValidWallPlacement(wr, wc, ori, walls, dummyPlayers)) continue;
        if (createsDeadEndPocket(wr, wc, ori, walls)) continue;

        walls.push({ r: wr, c: wc, orientation: ori, owner: 'MAZE', isMazeWall: true });
    }
    return walls;
}

document.getElementById('btn-start-match').addEventListener('click', async () => {
    if (!currentRoomData) return;
    await ensureVoiceAudioContext();
    applyVoiceSpeakerToPeers();
    const playersList = Object.values(currentRoomData.players || {}).filter(Boolean).sort((a, b) => a.slot - b.slot);

    if (isRelicHunterMode(currentRoomData.mode)) {
        if (playersList.length < 1 || playersList.length > 4) return showToast("Mode Relic Hunter membutuhkan 1 sampai 4 pemain!", true);
    } else {
        if (playersList.length < 2) return showToast("Minimal butuh 2 pemain asli untuk mulai!", true);
        if (currentRoomData.mode === 'Team Deathmatch' && playersList.length < 4) return showToast("Mode Team Deathmatch membutuhkan 4 pemain!", true);
    }

    const startPositions = [{ r: 8, c: 4 }, { r: 0, c: 4 }, { r: 4, c: 0 }, { r: 4, c: 8 }];

    if (currentRoomData.mode === 'Zombie') {
        const shuffled = [...playersList].sort(() => Math.random() - 0.5);
        const zombieCount = Math.max(1, Math.floor(shuffled.length / 2));
        const zombieSet = new Set(shuffled.slice(0, zombieCount).map(p => p.username.toLowerCase()));
        const mazeWalls = generateRandomZombieMazeWalls(startPositions);

        const usersSnap = await get(ref(db, 'users'));
        const allUsersMap = usersSnap.exists() ? usersSnap.val() : {};

        const matchPlayers = {};
        playersList.forEach((p, idx) => {
            const pKey = p.username.toLowerCase();
            const pos = startPositions[p.slot % startPositions.length];
            const isZ = zombieSet.has(pKey);
            const pUserData = allUsersMap[pKey] || (pKey === currentUser.username.toLowerCase() ? currentUser : {});
            const pInv = getUserSkillInventory(pUserData);

            matchPlayers[pKey] = {
                username: p.username.toUpperCase(),
                skin: p.skin,
                slot: p.slot,
                initialSlot: p.slot,
                team: isZ ? 'A' : 'B',
                role: isZ ? 'zombie' : 'human',
                initialZombie: isZ,
                infectedFromHuman: false,
                r: pos.r,
                c: pos.c,
                wallsLeft: 0,
                orderIndex: idx,
                invisUntil: 0,
                immortalActive: false,
                blindUntil: 0,
                detectorUntil: 0,
                skill1Count: isZ ? pInv.blind : pInv.invisibility,
                skill2Count: isZ ? pInv.detector : pInv.immortal,
                skill1Key: isZ ? 'blind' : 'invisibility',
                skill2Key: isZ ? 'detector' : 'immortal',
                skill1CooldownUntil: 0,
                skill2CooldownUntil: 0
            };
        });

        await update(ref(db, `rooms/${currentRoomId}`), {
            status: 'playing',
            mode: 'Zombie',
            matchStartTime: Date.now(),
            matchDurationSec: ZOMBIE_MATCH_DURATION_SEC,
            turnIndex: 0,
            turnOrder: playersList.map(p => p.username.toLowerCase()),
            walls: mazeWalls,
            matchPlayers,
            leftPlayers: {},
            winner: null,
            winnerTeam: null,
            winnerUsername: null
        });
        return;
    }

    if (isRelicHunterMode(currentRoomData.mode)) {
        const matchPlayers = {};
        const playerRelics = {};
        const usedColors = [];

        playersList.forEach((p, idx) => {
            const pKey = p.username.toLowerCase();
            const pos = startPositions[p.slot % startPositions.length];
            const colorIdx = pickRandomDeathmatchColorIndex(usedColors);
            usedColors.push(colorIdx);

            matchPlayers[pKey] = {
                username: p.username.toUpperCase(),
                skin: p.skin,
                slot: p.slot,
                initialSlot: colorIdx,
                dmColorIndex: colorIdx,
                r: pos.r,
                c: pos.c,
                wallsLeft: 0,
                collectedCount: 0,
                orderIndex: idx
            };
            playerRelics[pKey] = generateRelicCoords(15, [pos]);
        });

        await update(ref(db, `rooms/${currentRoomId}`), {
            status: 'playing',
            mode: 'Relic Hunter',
            matchStartTime: Date.now(),
            turnIndex: 0,
            turnOrder: playersList.map(p => p.username.toLowerCase()),
            walls: [],
            playerRelics,
            matchPlayers,
            leftPlayers: {},
            winner: null,
            winnerTeam: null,
            winnerUsername: null
        });
        return;
    }

    const matchPlayers = {};
    const usedMatchDmColors = [];
    playersList.forEach((p, idx) => {
        const pos = startPositions[p.slot];
        const entry = {
            username: p.username.toUpperCase(),
            skin: p.skin,
            slot: p.slot,
            initialSlot: p.slot,
            r: pos.r,
            c: pos.c,
            wallsLeft: 10,
            orderIndex: idx
        };

        if (currentRoomData.mode === 'Deathmatch') {
            const randColorIdx = pickRandomDeathmatchColorIndex(usedMatchDmColors);
            usedMatchDmColors.push(randColorIdx);
            entry.dmColorIndex = randColorIdx;
            entry.initialSlot = randColorIdx;
        } else {
            entry.team = p.team;
        }

        matchPlayers[p.username.toLowerCase()] = entry;
    });

    await update(ref(db, `rooms/${currentRoomId}`), {
        status: 'playing',
        matchStartTime: Date.now(),
        turnIndex: 0,
        turnOrder: playersList.map(p => p.username.toLowerCase()),
        walls: [],
        matchPlayers,
        leftPlayers: {},
        winner: null,
        winnerTeam: null,
        winnerUsername: null
    });
});

// ============================================================================
// 8. LOGIKA GRAPH, DINDING & BFS SHORTEST PATH KE BINTANG EMAS (4,4)
// ============================================================================
function normalizeWallsList(walls) {
    if (Array.isArray(walls)) return walls.filter(Boolean);
    if (walls && typeof walls === 'object') return Object.values(walls).filter(Boolean);
    return [];
}

function isBlockedByWall(r1, c1, r2, c2, walls) {
    const wallList = normalizeWallsList(walls);
    if (wallList.length === 0) return false;
    if (c1 === c2 && Math.abs(r1 - r2) === 1) {
        const topR = Math.min(r1, r2);
        return wallList.some(w => w.orientation === 'H' && w.r === topR && (w.c === c1 || w.c === c1 - 1));
    }
    if (r1 === r2 && Math.abs(c1 - c2) === 1) {
        const leftC = Math.min(c1, c2);
        return wallList.some(w => w.orientation === 'V' && w.c === leftC && (w.r === r1 || w.r === r1 - 1));
    }
    return true;
}

function getShortestStepsToGoal(startR, startC, walls) {
    if (startR === CENTER_GOAL.r && startC === CENTER_GOAL.c) return 0;

    const visited = Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(false));
    const queue = [{ r: startR, c: startC, dist: 0 }];
    visited[startR][startC] = true;

    const dirs = [{ dr: -1, dc: 0 }, { dr: 1, dc: 0 }, { dr: 0, dc: -1 }, { dr: 0, dc: 1 }];

    while (queue.length > 0) {
        const curr = queue.shift();
        for (const d of dirs) {
            const nr = curr.r + d.dr;
            const nc = curr.c + d.dc;
            if (nr >= 0 && nr < GRID_SIZE && nc >= 0 && nc < GRID_SIZE && !visited[nr][nc]) {
                if (!isBlockedByWall(curr.r, curr.c, nr, nc, walls)) {
                    if (nr === CENTER_GOAL.r && nc === CENTER_GOAL.c) return curr.dist + 1;
                    visited[nr][nc] = true;
                    queue.push({ r: nr, c: nc, dist: curr.dist + 1 });
                }
            }
        }
    }
    return -1;
}

function isValidWallPlacement(wr, wc, orientation, walls, matchPlayers) {
    const wallList = normalizeWallsList(walls);
    if (wr < 0 || wr >= GRID_SIZE - 1 || wc < 0 || wc >= GRID_SIZE - 1) return false;

    for (const w of wallList) {
        if (w.r === wr && w.c === wc) return false;
        if (w.orientation === orientation) {
            if (orientation === 'H' && w.r === wr && Math.abs(w.c - wc) === 1) return false;
            if (orientation === 'V' && w.c === wc && Math.abs(w.r - wr) === 1) return false;
        }
    }

    const testWalls = [...wallList, { r: wr, c: wc, orientation }];
    for (const p of Object.values(matchPlayers || {})) {
        if (!p) continue;
        if (getShortestStepsToGoal(p.r, p.c, testWalls) === -1) return false;
    }
    return true;
}

function getValidPawnMoves(myPlayer, allPlayers, walls, modeName = null) {
    const validMoves = [];
    const dirs = [{ dr: -1, dc: 0 }, { dr: 1, dc: 0 }, { dr: 0, dc: -1 }, { dr: 0, dc: 1 }];

    if (isZombieMode(modeName) || isRelicHunterMode(modeName)) {
        for (const d of dirs) {
            const nr = myPlayer.r + d.dr;
            const nc = myPlayer.c + d.dc;
            if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;
            if (isBlockedByWall(myPlayer.r, myPlayer.c, nr, nc, walls)) continue;
            validMoves.push({ r: nr, c: nc });
        }
        return validMoves;
    }

    const isOccupied = (r, c) => Object.values(allPlayers || {}).some(p => p && p.username !== myPlayer.username && p.r === r && p.c === c);

    for (const d of dirs) {
        const nr = myPlayer.r + d.dr;
        const nc = myPlayer.c + d.dc;
        if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;
        if (isBlockedByWall(myPlayer.r, myPlayer.c, nr, nc, walls)) continue;

        if (!isOccupied(nr, nc)) {
            validMoves.push({ r: nr, c: nc });
        } else {
            const jr = nr + d.dr;
            const jc = nc + d.dc;
            if (jr >= 0 && jr < GRID_SIZE && jc >= 0 && jc < GRID_SIZE &&
                !isBlockedByWall(nr, nc, jr, jc, walls) && !isOccupied(jr, jc)) {
                validMoves.push({ r: jr, c: jc });
            } else {
                const sideDirs = d.dr !== 0 ? [{ dr: 0, dc: -1 }, { dr: 0, dc: 1 }] : [{ dr: -1, dc: 0 }, { dr: 1, dc: 0 }];
                for (const sd of sideDirs) {
                    const sr = nr + sd.dr;
                    const sc = nc + sd.dc;
                    if (sr >= 0 && sr < GRID_SIZE && sc >= 0 && sc < GRID_SIZE &&
                        !isBlockedByWall(nr, nc, sr, sc, walls) && !isOccupied(sr, sc)) {
                        validMoves.push({ r: sr, c: sc });
                    }
                }
            }
        }
    }
    return validMoves;
}

// ============================================================================
// 9. RENDER ARENA 9x9, HUD ATAS & DRAG-AND-DROP DINDING
// ============================================================================
const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');
let cellSize = 40;
const boardPadding = 0;

let dragState = { active: false, orientation: 'H', hoverWr: -1, hoverWc: -1, isValid: false };
let lockedArenaDim = null;
let lastLayoutViewportKey = '';
let cachedRelicEvenGrad = null;
let cachedRelicOddGrad = null;
let cachedRelicGradCellSize = -1;

function ensureRelicTileGradients() {
    if (cachedRelicEvenGrad && cachedRelicOddGrad && cachedRelicGradCellSize === cellSize) {
        return;
    }
    const gap = Math.max(2, Math.floor(cellSize * 0.06));
    const evenGrad = ctx.createLinearGradient(0, 0, cellSize - gap, cellSize - gap);
    evenGrad.addColorStop(0, '#314263');
    evenGrad.addColorStop(1, '#212e47');

    const oddGrad = ctx.createLinearGradient(0, 0, cellSize - gap, cellSize - gap);
    oddGrad.addColorStop(0, '#202c42');
    oddGrad.addColorStop(1, '#161f30');

    cachedRelicEvenGrad = evenGrad;
    cachedRelicOddGrad = oddGrad;
    cachedRelicGradCellSize = cellSize;
}

function resizeCanvas() {
    const gameScreen = document.getElementById('game-screen');
    if (gameScreen.classList.contains('hidden')) return;

    const wrapper = document.getElementById('canvas-wrapper');
    const screenW = window.innerWidth;
    const screenH = window.innerHeight;
    const hudEl = document.querySelector('#game-screen > div:first-child');
    const hudH = hudEl ? hudEl.offsetHeight : 110;
    const verticalGapH = 28;
    const bottomControlsH = 136;
    const availableH = Math.max(220, screenH - hudH - verticalGapH - bottomControlsH);

    const viewportKey = `${screenW}x${screenH}`;
    const candidateDim = Math.floor(Math.min(screenW, availableH));

    if (lockedArenaDim === null || lastLayoutViewportKey !== viewportKey) {
        lockedArenaDim = candidateDim;
        lastLayoutViewportKey = viewportKey;
    }

    const maxDim = lockedArenaDim;
    wrapper.style.width = `${screenW}px`;
    wrapper.style.height = `${maxDim}px`;
    wrapper.style.minHeight = `${maxDim}px`;

    if (canvas.width !== maxDim || canvas.height !== maxDim) {
        canvas.width = maxDim;
        canvas.height = maxDim;
    }
    canvas.style.width = `${maxDim}px`;
    canvas.style.height = `${maxDim}px`;
    cellSize = maxDim / GRID_SIZE;
    ensureRelicTileGradients();

    if (currentRoomData && (currentRoomData.status === 'playing' || currentRoomData.status === 'finished')) {
        drawBoard();
        syncZombieCssTorches(isZombieMode(currentRoomData.mode));
    }
}
window.addEventListener('resize', resizeCanvas);

let zombieTickInterval = null;
let zombieRemainingSec = ZOMBIE_MATCH_DURATION_SEC;

function getZombieRemainingSec(room) {
    if (!room || !room.matchStartTime) return ZOMBIE_MATCH_DURATION_SEC;
    const elapsedSec = Math.floor((Date.now() - Number(room.matchStartTime)) / 1000);
    const total = Number(room.matchDurationSec || ZOMBIE_MATCH_DURATION_SEC);
    return Math.max(0, total - elapsedSec);
}

function isNearAnyTorch2x2(r, c) {
    return ZOMBIE_TORCH_COORDS.some(t => Math.abs(r - t.r) <= 1 && Math.abs(c - t.c) <= 1);
}

function isCellVisibleToPlayer3x3(myPlayer, r, c) {
    if (!myPlayer) return false;
    return Math.abs(r - myPlayer.r) <= 1 && Math.abs(c - myPlayer.c) <= 1;
}

function isPlayerInvisibleToEnemy(targetPlayer, viewerPlayer, nowMs = Date.now()) {
    if (!targetPlayer || !viewerPlayer) return false;
    const sameTeam = String(targetPlayer.team || '').toUpperCase() === String(viewerPlayer.team || '').toUpperCase();
    if (sameTeam) return false;
    return Number(targetPlayer.invisUntil || 0) > nowMs;
}

function canViewerSeeOtherPlayer(viewerPlayer, targetPlayer, nowMs = Date.now()) {
    if (!viewerPlayer || !targetPlayer) return false;
    if (String(viewerPlayer.username || '').toUpperCase() === String(targetPlayer.username || '').toUpperCase()) return true;
    if (isPlayerInvisibleToEnemy(targetPlayer, viewerPlayer, nowMs)) return false;
    if (targetPlayer.spottedByTorch || isNearAnyTorch2x2(targetPlayer.r, targetPlayer.c)) return true;
    return isCellVisibleToPlayer3x3(viewerPlayer, targetPlayer.r, targetPlayer.c);
}

function getEnemyAlertMarkersForViewer(viewerPlayer, allPlayers, nowMs = Date.now()) {
    if (!viewerPlayer || !allPlayers) return [];
    const markers = [];
    const seenKeys = new Set();
    const isZombieEntity = (p) => String(p?.role || '').toLowerCase() === 'zombie' || String(p?.team || '').toUpperCase() === 'A';
    const viewerIsZombie = isZombieEntity(viewerPlayer);
    const viewerTeam = String(viewerPlayer.team || '').toUpperCase();
    const detectorActive = viewerIsZombie && Number(viewerPlayer.detectorUntil || 0) > nowMs;

    const teammates = Object.values(allPlayers).filter((p) => {
        if (!p || !p.username) return false;
        return (isZombieEntity(p) === viewerIsZombie) || (viewerTeam && String(p.team || '').toUpperCase() === viewerTeam);
    });

    Object.values(allPlayers).forEach((enemy) => {
        if (!enemy || !enemy.username) return;
        const enemyUpper = String(enemy.username).toUpperCase();
        if (enemyUpper === String(viewerPlayer.username || '').toUpperCase()) return;
        if (viewerIsZombie === isZombieEntity(enemy)) return;

        if (detectorActive && !isZombieEntity(enemy)) {
            const key = `${enemyUpper}_${enemy.r}_${enemy.c}`;
            if (!seenKeys.has(key)) {
                seenKeys.add(key);
                markers.push({ r: enemy.r, c: enemy.c, fromDetector: true });
            }
            return;
        }

        if (isPlayerInvisibleToEnemy(enemy, viewerPlayer, nowMs)) return;

        if (teammates.some((mate) => isCellVisibleToPlayer3x3(mate, enemy.r, enemy.c))) {
            const key = `${enemyUpper}_${enemy.r}_${enemy.c}`;
            if (!seenKeys.has(key)) {
                seenKeys.add(key);
                markers.push({ r: enemy.r, c: enemy.c, fromDetector: false });
            }
        }
    });

    return markers;
}

function stopZombieLoop() {
    if (zombieTickInterval) {
        clearInterval(zombieTickInterval);
        zombieTickInterval = null;
    }
}

async function runZombieRealtimeTick() {
    if (!currentUser || !currentRoomId || !currentRoomData || currentRoomData.status !== 'playing' || !isZombieMode(currentRoomData.mode)) {
        stopZombieLoop();
        return;
    }

    const remSec = getZombieRemainingSec(currentRoomData);
    zombieRemainingSec = remSec;

    const matchPlayers = { ...(currentRoomData.matchPlayers || {}) };
    const myKey = currentUser.username.toLowerCase();
    const me = matchPlayers[myKey];

    if (remSec <= 0) {
        const aliveHumans = Object.values(matchPlayers).filter(p => p && String(p.role || '').toLowerCase() !== 'zombie');
        if (aliveHumans.length > 0) {
            await runTransaction(ref(db, `rooms/${currentRoomId}`), (curr) => {
                if (!curr || curr.status !== 'playing') return curr;
                return {
                    ...curr,
                    status: 'finished',
                    winner: 'TIM HUMAN (BIRU)',
                    winnerTeam: 'B',
                    winnerUsername: aliveHumans[0].username
                };
            }).catch(() => {});
        }
        return;
    }

    if (!me) return;

    const anyHumanAlive = Object.values(matchPlayers).some(
        p => p && String(p.role || '').toLowerCase() !== 'zombie' && String(p.team || '').toUpperCase() !== 'A'
    );

    if (!anyHumanAlive && String(currentRoomData.host || '').toUpperCase() === currentUser.username.toUpperCase()) {
        const firstOriginalZombie = Object.values(matchPlayers).find(p => p && p.initialZombie) || Object.values(matchPlayers)[0];
        await update(ref(db, `rooms/${currentRoomId}`), {
            status: 'finished',
            winner: 'TIM ZOMBIE (MERAH)',
            winnerTeam: 'A',
            winnerUsername: firstOriginalZombie ? firstOriginalZombie.username : 'ZOMBIE'
        }).catch(() => {});
    }

    renderMatchHUD(currentRoomData);
    drawBoard();
}

function syncZombieLoop(room) {
    if (!room || room.status !== 'playing' || !isZombieMode(room.mode)) {
        stopZombieLoop();
        return;
    }
    zombieRemainingSec = getZombieRemainingSec(room);
    if (!zombieTickInterval) zombieTickInterval = setInterval(runZombieRealtimeTick, 250);
}

async function activateZombieSkill(slotNum) {
    if (!currentUser || !currentRoomId || !currentRoomData || currentRoomData.status !== 'playing' || !isZombieMode(currentRoomData.mode)) return;
    const myKey = currentUser.username.toLowerCase();
    const me = currentRoomData.matchPlayers?.[myKey];
    if (!me) return;

    const nowMs = Date.now();
    const isZombie = String(me.role || '').toLowerCase() === 'zombie' || String(me.team || '').toUpperCase() === 'A';
    const countKey = slotNum === 1 ? 'skill1Count' : 'skill2Count';
    const cdKey = slotNum === 1 ? 'skill1CooldownUntil' : 'skill2CooldownUntil';
    const skillId = slotNum === 1 ? (isZombie ? 'blind' : 'invisibility') : (isZombie ? 'detector' : 'immortal');

    const countVal = Number(me[countKey] ?? 0);
    const cdUntil = Number(me[cdKey] || 0);

    if (countVal <= 0) return showToast("Jumlah skill sudah habis! Beli di Shop.", true);
    if (cdUntil > nowMs) return showToast(`Skill masih delay ${Math.ceil((cdUntil - nowMs) / 1000)} detik!`, true);

    const updates = {
        [`matchPlayers/${myKey}/${countKey}`]: countVal - 1,
        [`matchPlayers/${myKey}/${cdKey}`]: nowMs + ZOMBIE_SKILL_COOLDOWN_SEC * 1000
    };

    if (!isZombie && slotNum === 1) {
        updates[`matchPlayers/${myKey}/invisUntil`] = nowMs + ZOMBIE_INVIS_DURATION_MS;
        playSfx('skill');
        showToast("Invisibility aktif selama 10 detik!");
    } else if (!isZombie && slotNum === 2) {
        updates[`matchPlayers/${myKey}/immortalActive`] = true;
        playSfx('skill');
        showToast("Immortal aktif! Menahan 1 infeksi zombie.");
    } else if (isZombie && slotNum === 1) {
        Object.entries(currentRoomData.matchPlayers || {}).forEach(([pKey, pObj]) => {
            if (!pObj) return;
            const pIsZombie = String(pObj.role || '').toLowerCase() === 'zombie' || String(pObj.team || '').toUpperCase() === 'A';
            if (!pIsZombie) {
                updates[`matchPlayers/${pKey}/blindUntil`] = nowMs + ZOMBIE_BLIND_DURATION_MS;
            }
        });
        playSfx('skill');
        showToast("Blind aktif! Semua Human gelap gulita selama 3 detik.");
    } else if (isZombie && slotNum === 2) {
        updates[`matchPlayers/${myKey}/detectorUntil`] = nowMs + ZOMBIE_DETECTOR_DURATION_MS;
        playSfx('skill');
        showToast("Detector aktif! Lokasi semua Human tampil selama 3 detik.");
    }

    await update(ref(db, `rooms/${currentRoomId}`), updates).catch(() => {});

    let committedInv = null;
    await runTransaction(ref(db, `users/${myKey}/zombieSkills`), (currInv) => {
        const baseInv = getUserSkillInventory({ zombieSkills: currInv });
        const nextInv = {
            ...baseInv,
            [skillId]: Math.max(0, Number(baseInv[skillId] || 0) - 1)
        };
        committedInv = nextInv;
        return nextInv;
    }).catch(() => {});
    if (committedInv) {
        currentUser = { ...currentUser, zombieSkills: committedInv };
    }
}

document.getElementById('btn-skill-1')?.addEventListener('click', () => activateZombieSkill(1));
document.getElementById('btn-skill-2')?.addEventListener('click', () => activateZombieSkill(2));

function syncZombieCssTorches(visible) {
    const layer = document.getElementById('zombie-torch-layer');
    if (!layer) return;

    if (!visible) {
        layer.classList.add('hidden');
        layer.innerHTML = '';
        return;
    }

    layer.classList.remove('hidden');
    const canvasRect = canvas.getBoundingClientRect();
    const wrapperRect = layer.parentElement.getBoundingClientRect();
    const offsetX = canvasRect.left - wrapperRect.left;
    const offsetY = canvasRect.top - wrapperRect.top;

    const corners = [
        { x: offsetX + 4, y: offsetY + 4, tilt: '-12deg' },
        { x: offsetX + canvasRect.width - 4, y: offsetY + 4, tilt: '12deg' },
        { x: offsetX + 4, y: offsetY + canvasRect.height - 4, tilt: '-12deg' },
        { x: offsetX + canvasRect.width - 4, y: offsetY + canvasRect.height - 4, tilt: '12deg' }
    ];

    const stakeW = Math.max(6, Math.round(cellSize * 0.16));
    const stakeH = Math.max(16, Math.round(cellSize * 0.44));
    const flameW = Math.max(10, Math.round(cellSize * 0.28));
    const flameH = Math.max(14, Math.round(cellSize * 0.4));
    const flameBottom = Math.max(9, Math.round(stakeH * 0.6));

    layer.innerHTML = corners.map(c => `
        <div class="zombie-torch-stake" style="left:${Math.round(c.x - stakeW / 2)}px;top:${Math.round(c.y - stakeH * 0.75)}px;width:${stakeW}px;height:${stakeH}px;transform:rotate(${c.tilt});">
            <div class="zombie-torch-flame" style="bottom:${flameBottom}px;width:${flameW}px;height:${flameH}px;"></div>
        </div>
    `).join('');
}

function startOrUpdateMatchScreen(room) {
    const gameScreen = document.getElementById('game-screen');
    const wasHidden = gameScreen.classList.contains('hidden');

        if (room.status === 'playing' && wasHidden) {
        rewardClaimed = false;
        claimedMatchId = null;
        leavePenaltyAppliedForMatch = false;
        lockedArenaDim = null;
        ensureWinSfxPreloaded();
        startRoomVoiceChat(room.id || currentRoomId);
    } else if (room.status === 'playing' && !voiceState.active) {
        startRoomVoiceChat(room.id || currentRoomId);
    }

    document.getElementById('main-app').classList.add('hidden');
    gameScreen.classList.remove('hidden');
    syncLobbyBgm();
    resizeCanvas();
    renderMatchHUD(room);
    drawBoard();
    syncZombieCssTorches(isZombieMode(room.mode));
    syncZombieLoop(room);
    syncRelicRadarLoop(room);

    if (room.status === 'finished' && typeof room.winner === 'string' && room.winner.trim() !== '') {
        stopZombieLoop();
        stopAfkTimer();
        handleMatchFinished(room);
    } else if (!autoReturnLobbyTimer) {
        document.getElementById('victory-modal').classList.add('hidden');
    }
}

function renderMatchHUD(room) {
    const hud = document.getElementById('match-players-hud');
    hud.innerHTML = '';

    const wallCtrl = document.getElementById('wall-controls-container');
    const zombieCtrl = document.getElementById('zombie-skills-container');
    const myKey = currentUser.username.toLowerCase();
    const myMatchPlayer = room.matchPlayers?.[myKey];

    if (isZombieMode(room.mode)) {
        stopAfkTimer();
        if (wallCtrl) wallCtrl.classList.add('hidden');
        if (zombieCtrl) {
            zombieCtrl.classList.remove('hidden');
            zombieCtrl.classList.add('flex');
        }

        const remSec = getZombieRemainingSec(room);
        zombieRemainingSec = remSec;
        const isZombie = myMatchPlayer
            ? (String(myMatchPlayer.role || '').toLowerCase() === 'zombie' || String(myMatchPlayer.team || '').toUpperCase() === 'A')
            : false;

        const banner = document.getElementById('turn-indicator-banner');
        banner.textContent = `MODE ZOMBIE • SISA WAKTU: ${remSec}s`;
        banner.className = `text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
            remSec <= 5 ? 'bg-amber-400 text-slate-950 animate-pulse' : 'bg-rose-600 text-white'
        }`;

        const roleBadge = document.getElementById('zombie-role-badge');
        if (roleBadge) {
            roleBadge.textContent = isZombie ? 'ZOMBIE (TIM MERAH)' : 'HUMAN (TIM BIRU)';
            roleBadge.className = isZombie
                ? 'text-[10px] font-extrabold px-2 py-0.5 rounded bg-rose-500/20 text-rose-400'
                : 'text-[10px] font-extrabold px-2 py-0.5 rounded bg-sky-500/20 text-sky-400';
        }

        const nowMs = Date.now();
        const s1Btn = document.getElementById('btn-skill-1');
        const s2Btn = document.getElementById('btn-skill-2');
        const s1Name = document.getElementById('skill-1-name');
        const s2Name = document.getElementById('skill-2-name');
        const s1Status = document.getElementById('skill-1-status');
        const s2Status = document.getElementById('skill-2-status');

        if (s1Name && s2Name && s1Status && s2Status && s1Btn && s2Btn) {
            s1Name.textContent = isZombie ? 'Blind' : 'Invisibility';
            s2Name.textContent = isZombie ? 'Detector' : 'Immortal';

            const c1 = Number(myMatchPlayer?.skill1Count ?? 0);
            const c2 = Number(myMatchPlayer?.skill2Count ?? 0);
            const cd1Sec = Math.max(0, Math.ceil((Number(myMatchPlayer?.skill1CooldownUntil || 0) - nowMs) / 1000));
            const cd2Sec = Math.max(0, Math.ceil((Number(myMatchPlayer?.skill2CooldownUntil || 0) - nowMs) / 1000));

            s1Btn.disabled = room.status !== 'playing' || c1 <= 0 || cd1Sec > 0;
            s2Btn.disabled = room.status !== 'playing' || c2 <= 0 || cd2Sec > 0;

            s1Status.textContent = cd1Sec > 0 ? `Sisa: ${c1} • Delay ${cd1Sec}s` : `Sisa: ${c1} • ${c1 > 0 ? 'Siap' : 'Habis'}`;
            s2Status.textContent = cd2Sec > 0 ? `Sisa: ${c2} • Delay ${cd2Sec}s` : `Sisa: ${c2} • ${c2 > 0 ? 'Siap' : 'Habis'}`;
        }

        const playersSorted = Object.values(room.matchPlayers || {}).filter(Boolean).sort((a, b) => a.orderIndex - b.orderIndex);
        playersSorted.forEach(p => {
            const pKey = String(p.username || '').toLowerCase();
            const domKey = getVoiceCardDomKey(pKey);
            const isSpeakingNow = speakingPlayerKeys.has(pKey);
            const pIsZombie = String(p.role || '').toLowerCase() === 'zombie' || String(p.team || '').toUpperCase() === 'A';
            const isInvisActive = !pIsZombie && Number(p.invisUntil || 0) > nowMs;
            const ballColor = pIsZombie ? '#ef4444' : '#3b82f6';
            const hudTokenHtml = `<span class="${isInvisActive ? 'opacity-40 transition-opacity' : 'transition-opacity'} inline-flex items-center">${renderPlayerTokenHtml(p, 'w-3.5 h-3.5', 'text-xs')}</span>`;
            const labelRole = pIsZombie ? 'Zombie' : 'Human';

            const card = document.createElement('div');
            card.id = `player-card-${domKey}`;
            card.className = `p-1.5 rounded-lg border transition-all ${
                pIsZombie ? 'bg-rose-950/35 border-rose-500/40' : 'bg-sky-950/35 border-sky-500/40'
            } ${isSpeakingNow ? 'ring-1 ring-emerald-400' : ''}`;
            card.innerHTML = `
                <div class="flex items-center justify-between gap-1">
                    <div class="flex items-center gap-1.5 overflow-hidden">
                        ${hudTokenHtml}
                        <span class="font-bold text-[11px] truncate text-white">${p.username.toUpperCase()}</span>
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                        <div id="voice-badge-${domKey}" class="relative w-5 h-5 rounded-full flex items-center justify-center transition-all ${
                            isSpeakingNow ? 'bg-emerald-400 text-slate-950 scale-110' : 'bg-slate-800 text-slate-400'
                        }">
                            <span id="voice-ring-${domKey}" class="${isSpeakingNow ? '' : 'hidden'} absolute inset-0 rounded-full border-2 border-emerald-400 voice-ring"></span>
                            <i class="fas fa-microphone text-[9px]"></i>
                        </div>
                        <span class="text-[9px] font-extrabold px-1.5 py-0.5 rounded ${
                            pIsZombie ? 'bg-rose-500/20 text-rose-300' : 'bg-sky-500/20 text-sky-300'
                        }">${labelRole}</span>
                    </div>
                </div>
                <div class="text-[9px] text-slate-400 mt-1 flex items-center justify-between gap-1" style="color:${ballColor}">
                    <span>${pIsZombie ? 'Tim Merah' : 'Tim Biru'}</span>
                    <span class="text-slate-300 shrink-0">${p.immortalActive ? '🛡️ Immortal' : (Number(p.invisUntil || 0) > nowMs ? '👻 Invis' : '')}</span>
                </div>
            `;
            hud.appendChild(card);
        });
        return;
    }

    if (isRelicHunterMode(room.mode)) {
        stopAfkTimer();
        if (wallCtrl) wallCtrl.classList.add('hidden');
        if (zombieCtrl) {
            zombieCtrl.classList.add('hidden');
            zombieCtrl.classList.remove('flex');
        }

        let relicPanel = document.getElementById('relic-hunter-panel');
        if (!relicPanel) {
            relicPanel = document.createElement('div');
            relicPanel.id = 'relic-hunter-panel';
            relicPanel.className = "w-full max-w-md flex items-center justify-between gap-2 bg-slate-900/90 border border-amber-500/30 rounded-xl px-3 py-2";
            document.getElementById('bottom-action-panel').appendChild(relicPanel);
        }
        relicPanel.classList.remove('hidden');

        const playersSorted = Object.values(room.matchPlayers || {}).filter(Boolean).sort((a, b) => a.orderIndex - b.orderIndex);
        const pCount = Math.min(4, Math.max(1, playersSorted.length));
        const chancePct = Math.round((RELIC_CHANCE_BY_COUNT[pCount] || 0.5) * 100);

        const banner = document.getElementById('turn-indicator-banner');
        const nextBannerText = `PELUANG KOIN: ${chancePct}% (${pCount} PEMAIN)`;
        if (banner.textContent !== nextBannerText) {
            banner.textContent = nextBannerText;
            banner.className = "text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-500 text-slate-950";
        }

        if (relicPanel.dataset.chancePct !== String(chancePct)) {
            relicPanel.dataset.chancePct = String(chancePct);
            relicPanel.innerHTML = `
                <div class="text-[11px] text-slate-300 leading-tight w-full">
                    <div class="font-bold text-amber-400">Radar Relik 5x5 Aktif</div>
                    <div class="text-[10px] text-slate-400">Ambil "?" • Peluang ${chancePct}% (+100 Koin) • Keluar via tombol Keluar</div>
                </div>
            `;
        }

        const activeDomKeys = new Set();
        playersSorted.forEach(p => {
            const pKey = String(p.username || '').toLowerCase();
            const domKey = getVoiceCardDomKey(pKey);
            activeDomKeys.add(domKey);
            const isSpeakingNow = speakingPlayerKeys.has(pKey);
            const ballColor = getPlayerBallColor(p);
            const collectedText = `? ${p.collectedCount || 0}`;
            let card = document.getElementById(`player-card-${domKey}`);

            if (!card) {
                const hudTokenHtml = renderPlayerTokenHtml(p, 'w-3.5 h-3.5', 'text-xs');
                card = document.createElement('div');
                card.id = `player-card-${domKey}`;
                card.className = "p-1.5 rounded-lg border bg-slate-900/80 border-slate-800 transition-all";
                card.innerHTML = `
                    <div class="flex items-center justify-between gap-1">
                        <div class="flex items-center gap-1.5 overflow-hidden">
                            ${hudTokenHtml}
                            <span class="font-bold text-[11px] truncate text-white">${p.username.toUpperCase()}</span>
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                            <div id="voice-badge-${domKey}" class="relative w-5 h-5 rounded-full flex items-center justify-center transition-all bg-slate-800 text-slate-400">
                                <span id="voice-ring-${domKey}" class="hidden absolute inset-0 rounded-full border-2 border-emerald-400 voice-ring"></span>
                                <i class="fas fa-microphone text-[9px]"></i>
                            </div>
                            <span id="relic-count-${domKey}" class="text-[10px] font-extrabold text-amber-300">${collectedText}</span>
                        </div>
                    </div>
                    <div class="text-[9px] text-slate-400 mt-1 flex items-center justify-between gap-1">
                        <span style="color:${ballColor}">Bebas Bergerak</span>
                    </div>
                `;
                hud.appendChild(card);
            }

            const countEl = document.getElementById(`relic-count-${domKey}`);
            if (countEl && countEl.textContent !== collectedText) {
                countEl.textContent = collectedText;
            }
            setVoiceSpeakingIndicator(pKey, isSpeakingNow);
        });

        hud.querySelectorAll('[id^="player-card-"]').forEach(existingCard => {
            const cardKey = existingCard.id.replace('player-card-', '');
            if (!activeDomKeys.has(cardKey)) {
                existingCard.remove();
            }
        });
        return;
    }

    const oldRelicPanel = document.getElementById('relic-hunter-panel');
    if (oldRelicPanel) oldRelicPanel.classList.add('hidden');

    if (wallCtrl) wallCtrl.classList.remove('hidden');
    if (zombieCtrl) {
        zombieCtrl.classList.add('hidden');
        zombieCtrl.classList.remove('flex');
    }

    const turnOrder = (room.turnOrder || []).filter(k => room.matchPlayers && room.matchPlayers[k]);
    if (turnOrder.length === 0) return;
    const activeKey = turnOrder[room.turnIndex % turnOrder.length];
    const activePlayer = room.matchPlayers[activeKey];
    if (!activePlayer) return;

    const banner = document.getElementById('turn-indicator-banner');
    const isMyTurn = activeKey === currentUser.username.toLowerCase();
    banner.textContent = room.status === 'finished'
        ? "PERTANDINGAN SELESAI"
        : (isMyTurn ? "GILIRAN KAMU!" : `Giliran: ${activePlayer.username.toUpperCase()}`);
    banner.className = `text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
        isMyTurn && room.status === 'playing' ? 'bg-emerald-500 text-slate-950 animate-pulse' : 'bg-slate-800 text-slate-300'
    }`;

    const walls = room.walls || [];
    const playersSorted = Object.values(room.matchPlayers).filter(Boolean).sort((a, b) => a.orderIndex - b.orderIndex);

    syncWallButtonsColor(myMatchPlayer);

    playersSorted.forEach(p => {
        const ballColor = getPlayerBallColor(p);
        const hudTokenHtml = renderPlayerTokenHtml(p, 'w-3.5 h-3.5', 'text-xs');
        const pKey = String(p.username || '').toLowerCase();
        const isTurn = pKey === activeKey && room.status === 'playing';
        const stepsToGoal = getShortestStepsToGoal(p.r, p.c, walls);

        let wallBarsHtml = '';
        for (let i = 0; i < 10; i++) {
            const activeBar = i < p.wallsLeft;
            wallBarsHtml += `<span class="inline-block w-1 h-2.5 rounded-sm" style="background:${activeBar ? ballColor : '#334155'}"></span>`;
        }

        const teamUpper = p.team ? String(p.team).toUpperCase() : '';
        const teamName = getTeamDisplayName(teamUpper);
        const teamBadgeHtml = room.mode === 'Team Deathmatch' && teamName
            ? `<span class="text-[9px] px-1.5 py-0.5 rounded flex-shrink-0 ${teamUpper === 'A' ? 'bg-rose-500/20 text-rose-400' : 'bg-sky-500/20 text-sky-400'}">${teamName}</span>`
            : '';
        const timerSec = isTurn && afkActivePlayerKey === pKey ? afkRemainingSec : 30;
        const timerClass = isTurn && timerSec <= 10
            ? 'text-[9px] font-mono font-bold text-rose-400 animate-pulse mt-1 leading-none'
            : 'text-[9px] font-mono font-bold text-slate-400 mt-1 leading-none';
        const afkBadgeHtml = isTurn
            ? `<span id="afk-timer-${pKey}" class="${timerClass}">⏰ ${timerSec}s</span>`
            : '';

        const domKey = getVoiceCardDomKey(pKey);
        const isSpeakingNow = speakingPlayerKeys.has(pKey);

        const card = document.createElement('div');
        card.id = `player-card-${domKey}`;
        card.className = `p-1.5 rounded-lg border min-h-[54px] transition-all ${
            isTurn ? 'bg-slate-800/95 border-amber-400 shadow-md' : 'bg-slate-900/70 border-slate-800 opacity-80'
        } ${isSpeakingNow ? 'ring-1 ring-emerald-400' : ''}`;
        card.innerHTML = `
            <div class="flex items-start justify-between gap-1">
                <div class="flex flex-col overflow-hidden">
                    <div class="flex items-center gap-1.5 overflow-hidden">
                        ${hudTokenHtml}
                        <span class="font-bold text-[11px] truncate text-white">${p.username.toUpperCase()}</span>
                        ${teamBadgeHtml}
                    </div>
                    <div class="flex items-center gap-1.5 mt-2">
                        <div class="flex items-center gap-0.5">${wallBarsHtml}</div>
                    </div>
                </div>
                <div class="flex flex-col items-end flex-shrink-0 gap-1">
                    <div class="flex items-center gap-1">
                        <div id="voice-badge-${domKey}" class="relative w-5 h-5 rounded-full flex items-center justify-center transition-all ${
                            isSpeakingNow ? 'bg-emerald-400 text-slate-950 scale-110' : 'bg-slate-800 text-slate-400'
                        }">
                            <span id="voice-ring-${domKey}" class="${isSpeakingNow ? '' : 'hidden'} absolute inset-0 rounded-full border-2 border-emerald-400 voice-ring"></span>
                            <i class="fas fa-microphone text-[9px]"></i>
                        </div>
                        <span class="text-[10px] font-extrabold text-amber-300 bg-amber-500/10 px-1.5 py-0.5 rounded" title="Total Step ke Bintang Emas">
                            <i class="fas fa-shoe-prints text-[8px] mr-0.5"></i>${stepsToGoal} step
                        </span>
                    </div>
                    ${afkBadgeHtml}
                </div>
            </div>
        `;
        hud.appendChild(card);
    });

    if (room.status === 'playing') syncAfkTimerWithMatch(room);
}

function drawBoard() {
    if (!currentRoomData || !currentRoomData.matchPlayers) return;
    const room = currentRoomData;
    const walls = room.walls || [];
    const players = room.matchPlayers;
    const myKey = currentUser.username.toLowerCase();
    const nowMs = Date.now();

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#090d16';
    ctx.fillRect(boardPadding, boardPadding, canvas.width, canvas.height);

        if (isRelicHunterMode(room.mode)) {
        const myPlayerObj = players[myKey];
        const myRelics = Array.isArray(room.playerRelics?.[myKey]) ? room.playerRelics[myKey] : [];
        ctx.fillStyle = '#141c2e';
        ctx.fillRect(boardPadding, boardPadding, canvas.width, canvas.height);


        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 1;
        for (let i = 0; i <= GRID_SIZE; i++) {
            const pos = boardPadding + i * cellSize;
            ctx.beginPath();
            ctx.moveTo(pos, boardPadding);
            ctx.lineTo(pos, boardPadding + canvas.height);
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(boardPadding, pos);
            ctx.lineTo(boardPadding + canvas.width, pos);
            ctx.stroke();
        }
        ctx.restore();

        if (myPlayerObj) {
            const centerX = boardPadding + (myPlayerObj.c + 0.5) * cellSize;
            const centerY = boardPadding + (myPlayerObj.r + 0.5) * cellSize;
            const radarRadius = cellSize * 2.95;

            ctx.save();
            ctx.beginPath();
            ctx.arc(centerX, centerY, radarRadius, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(16, 185, 129, 0.08)';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = 'rgba(52, 211, 153, 0.75)';
            ctx.stroke();

            const innerCircleRadius = radarRadius * 0.36;

            // Lingkaran sedang di dalam lingkaran scan besar (sedikit lebih kecil)
            ctx.beginPath();
            ctx.arc(centerX, centerY, innerCircleRadius, 0, Math.PI * 2);
            ctx.lineWidth = 1.4;
            ctx.strokeStyle = 'rgba(52, 211, 153, 0.45)';
            ctx.stroke();

            // Garis melintang horizontal & vertikal di luar lingkaran sedang hingga tepi lingkaran besar
            ctx.beginPath();
            ctx.moveTo(centerX - radarRadius, centerY);
            ctx.lineTo(centerX - innerCircleRadius, centerY);
            ctx.moveTo(centerX + innerCircleRadius, centerY);
            ctx.lineTo(centerX + radarRadius, centerY);

            ctx.moveTo(centerX, centerY - radarRadius);
            ctx.lineTo(centerX, centerY - innerCircleRadius);
            ctx.moveTo(centerX, centerY + innerCircleRadius);
            ctx.lineTo(centerX, centerY + radarRadius);

            ctx.lineWidth = 1.25;
            ctx.strokeStyle = 'rgba(52, 211, 153, 0.42)';
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(centerX, centerY, radarRadius, 0, Math.PI * 2);
            ctx.clip();

            const sweepAngle = ((Date.now() % 2400) / 2400) * Math.PI * 2 - Math.PI / 2;
            const sweepSpread = 1.65;

            // Arah tegak lurus ke kiri dari garis sweep (searah berlawanan jarum jam)
            const leftDirX = Math.cos(sweepAngle - Math.PI / 2);
            const leftDirY = Math.sin(sweepAngle - Math.PI / 2);
            const gradStartX = centerX;
            const gradStartY = centerY;
            const gradEndX = centerX + leftDirX * radarRadius;
            const gradEndY = centerY + leftDirY * radarRadius;

            ctx.filter = 'none';
            const sweepGrad = ctx.createLinearGradient(gradStartX, gradStartY, gradEndX, gradEndY);
            sweepGrad.addColorStop(0, 'rgba(52, 211, 153, 0.36)');
            sweepGrad.addColorStop(0.6, 'rgba(52, 211, 153, 0.16)');
            sweepGrad.addColorStop(1, 'rgba(52, 211, 153, 0.02)');
            ctx.beginPath();
            ctx.moveTo(centerX, centerY);
            ctx.arc(centerX, centerY, radarRadius, sweepAngle - sweepSpread, sweepAngle, false);
            ctx.closePath();
            ctx.fillStyle = sweepGrad;
            ctx.fill();

            const rightEdgeX = centerX + Math.cos(sweepAngle) * radarRadius;
            const rightEdgeY = centerY + Math.sin(sweepAngle) * radarRadius;
            ctx.beginPath();
            ctx.moveTo(centerX, centerY);
            ctx.lineTo(rightEdgeX, rightEdgeY);
            ctx.lineWidth = 2.2;
            ctx.strokeStyle = 'rgba(110, 231, 183, 0.95)';
            ctx.stroke();

            ctx.restore();

            const twoPi = Math.PI * 2;
            const normPositive = (ang) => ((ang % twoPi) + twoPi) % twoPi;
            const sweepEndNorm = normPositive(sweepAngle);

            myRelics.forEach(item => {
                const qx = boardPadding + (item.c + 0.5) * cellSize;
                const qy = boardPadding + (item.r + 0.5) * cellSize;
                const dist = Math.hypot(qx - centerX, qy - centerY);

                if (dist <= radarRadius) {
                    const relicAngleNorm = normPositive(Math.atan2(qy - centerY, qx - centerX));
                    const deltaFromEnd = normPositive(sweepEndNorm - relicAngleNorm);

                    if (deltaFromEnd <= sweepSpread) {
                        const visibilityAlpha = Math.max(0.25, 1 - (deltaFromEnd / sweepSpread) * 0.75);
                        ctx.save();
                        ctx.globalAlpha = visibilityAlpha;
                        ctx.fillStyle = '#fbbf24';
                        ctx.font = `900 ${Math.floor(cellSize * 0.58)}px sans-serif`;
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText('?', qx, qy + 1);
                        ctx.restore();
                    }
                }
            });

            const validMoves = getValidPawnMoves(myPlayerObj, players, walls, 'Relic Hunter');
            validMoves.forEach(m => {
                const sx = boardPadding + (m.c + 0.5) * cellSize;
                const sy = boardPadding + (m.r + 0.5) * cellSize;
                ctx.save();
                ctx.fillStyle = getPlayerBallColor(myPlayerObj);
                ctx.globalAlpha = 0.45;
                ctx.beginPath();
                ctx.arc(sx, sy, cellSize * 0.15, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            });
        }

        Object.values(players).filter(Boolean).forEach(p => {
            const cx = boardPadding + (p.c + 0.5) * cellSize;
            const cy = boardPadding + (p.r + 0.5) * cellSize;
            const equippedSkin = getEquippedSkinObj(p);

            if (equippedSkin) {
                ctx.save();
                ctx.filter = getSkinFilterCss(p);
                ctx.font = `${Math.floor(cellSize * 0.68)}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(equippedSkin.icon, cx, cy + 1);
                ctx.restore();
            } else {
                ctx.beginPath();
                ctx.arc(cx, cy, cellSize * 0.35, 0, Math.PI * 2);
                ctx.fillStyle = getPlayerBallColor(p);
                ctx.fill();
            }
        });
                drawRelicCoinPopups();
        drawPlayerEmojiPopups(players);
        return;
    }

    if (isZombieMode(room.mode)) {
        const myPlayerObj = players[myKey];
        const myIsZombie = myPlayerObj
            ? (String(myPlayerObj.role || '').toLowerCase() === 'zombie' || String(myPlayerObj.team || '').toUpperCase() === 'A')
            : false;
        const isHumanBlinded = Boolean(myPlayerObj && !myIsZombie && Number(myPlayerObj.blindUntil || 0) > nowMs);

        if (isHumanBlinded) {
            ctx.save();
            ctx.fillStyle = '#020617';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.restore();

            syncZombieCssTorches(false);

            Object.values(players).filter(Boolean).forEach(p => {
                const pIsZombie = String(p.role || '').toLowerCase() === 'zombie' || String(p.team || '').toUpperCase() === 'A';
                if (!pIsZombie) return;
                ctx.save();
                ctx.fillStyle = '#ef4444';
                ctx.font = `900 ${Math.floor(cellSize * 0.65)}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText('!', boardPadding + (p.c + 0.5) * cellSize, boardPadding + (p.r + 0.5) * cellSize + 1);
                ctx.restore();
            });
            return;
        }

        const remSec = getZombieRemainingSec(room);
        const revealProgress = remSec <= 5 ? Math.min(1, Math.max(0, (5 - remSec) / 5)) : 0;

        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 1;
        for (let i = 0; i <= GRID_SIZE; i++) {
            const pos = boardPadding + i * cellSize;
            ctx.beginPath();
            ctx.moveTo(pos, boardPadding);
            ctx.lineTo(pos, boardPadding + canvas.height);
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(boardPadding, pos);
            ctx.lineTo(boardPadding + canvas.width, pos);
            ctx.stroke();
        }
        ctx.restore();

        walls.forEach(w => drawWallShape(w.r, w.c, w.orientation, '#ffffff', 1.0));

        if (room.status === 'playing' && myPlayerObj) {
            const stepColor = myIsZombie ? '#ef4444' : '#3b82f6';
            const validMoves = getValidPawnMoves(myPlayerObj, players, walls, 'Zombie');
            validMoves.forEach(m => {
                const sx = boardPadding + m.c * cellSize + cellSize / 2;
                const sy = boardPadding + m.r * cellSize + cellSize / 2;
                ctx.save();
                ctx.fillStyle = stepColor;
                ctx.globalAlpha = 0.55;
                ctx.beginPath();
                ctx.arc(sx, sy, cellSize * 0.16, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            });
        }

        const forceRevealAll = remSec <= 5;
        const cellBuckets = new Map();
        Object.values(players).filter(Boolean).forEach(p => {
            if (!forceRevealAll && !canViewerSeeOtherPlayer(myPlayerObj, p, nowMs)) return;
            const key = `${p.r},${p.c}`;
            if (!cellBuckets.has(key)) cellBuckets.set(key, []);
            cellBuckets.get(key).push(p);
        });

        cellBuckets.forEach(group => {
            group.forEach((p, idx) => {
                const pIsZombie = String(p.role || '').toLowerCase() === 'zombie' || String(p.team || '').toUpperCase() === 'A';
                const isInvisActive = !pIsZombie && Number(p.invisUntil || 0) > nowMs;
                const tokenAlpha = isInvisActive ? 0.4 : 1.0;
                const ballColor = pIsZombie ? '#ef4444' : '#3b82f6';
                const offsetSpread = group.length > 1 ? cellSize * 0.16 : 0;
                const angle = (idx * Math.PI * 2) / Math.max(1, group.length);
                const cx = boardPadding + p.c * cellSize + cellSize / 2 + Math.cos(angle) * offsetSpread;
                const cy = boardPadding + p.r * cellSize + cellSize / 2 + Math.sin(angle) * offsetSpread;
                const radius = group.length > 1 ? cellSize * 0.24 : cellSize * 0.35;
                const equippedSkin = getEquippedSkinObj(p);

                ctx.save();
                ctx.globalAlpha = tokenAlpha;
                if (equippedSkin) {
                    ctx.filter = getSkinFilterCss(p);
                    ctx.font = `${Math.floor(cellSize * (group.length > 1 ? 0.48 : 0.68))}px sans-serif`;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(equippedSkin.icon, cx, cy + 1);
                } else {
                    ctx.beginPath();
                    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
                    ctx.fillStyle = ballColor;
                    ctx.fill();
                }
                ctx.restore();
            });
        });

        const darknessAlpha = 1 - revealProgress;
        if (darknessAlpha > 0.005) {
            if (!window.zombieDarkMaskCanvas) window.zombieDarkMaskCanvas = document.createElement('canvas');
            const maskCanvas = window.zombieDarkMaskCanvas;
            if (maskCanvas.width !== canvas.width || maskCanvas.height !== canvas.height) {
                maskCanvas.width = canvas.width;
                maskCanvas.height = canvas.height;
            }
            const mctx = maskCanvas.getContext('2d');
            mctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);

            mctx.globalCompositeOperation = 'source-over';
            mctx.filter = 'none';
            mctx.fillStyle = `rgba(2, 6, 23, ${darknessAlpha})`;
            mctx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);

            mctx.globalCompositeOperation = 'destination-out';
            mctx.filter = `blur(${Math.max(8, Math.floor(cellSize * 0.32))}px)`;
            mctx.fillStyle = 'rgba(0, 0, 0, 1)';

            ZOMBIE_TORCH_COORDS.forEach(t => {
                mctx.beginPath();
                mctx.arc(boardPadding + (t.c + 0.5) * cellSize, boardPadding + (t.r + 0.5) * cellSize, cellSize * 1.05, 0, Math.PI * 2);
                mctx.fill();
            });

            if (myPlayerObj) {
                mctx.beginPath();
                mctx.arc(boardPadding + (myPlayerObj.c + 0.5) * cellSize, boardPadding + (myPlayerObj.r + 0.5) * cellSize, cellSize * 1.45, 0, Math.PI * 2);
                mctx.fill();
            }

            ctx.save();
            ctx.drawImage(maskCanvas, 0, 0);
            ctx.restore();
        }

        ZOMBIE_TORCH_COORDS.forEach(t => {
            const tx = boardPadding + t.c * cellSize + cellSize / 2;
            const ty = boardPadding + t.r * cellSize + cellSize / 2;
            ctx.save();
            const grad = ctx.createRadialGradient(tx, ty, cellSize * 0.08, tx, ty, cellSize * 1.1);
            grad.addColorStop(0, 'rgba(251, 191, 36, 0.38)');
            grad.addColorStop(0.6, 'rgba(245, 158, 11, 0.14)');
            grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(tx, ty, cellSize * 1.1, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        });

        syncZombieCssTorches(true);

        const alertMarkers = getEnemyAlertMarkersForViewer(myPlayerObj, players, nowMs);
                alertMarkers.forEach(m => {
            ctx.save();
            ctx.fillStyle = '#ef4444';
            ctx.font = `900 ${Math.floor(cellSize * 0.62)}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('!', boardPadding + m.c * cellSize + cellSize / 2, boardPadding + m.r * cellSize + cellSize / 2);
            ctx.restore();
        });
        drawPlayerEmojiPopups(players);
        return;
    }

    const turnOrder = room.turnOrder || [];
    const activeKey = turnOrder.length > 0 ? turnOrder[room.turnIndex % turnOrder.length] : null;
    const isMyTurn = room.status === 'playing' && activeKey === myKey;

    ctx.fillStyle = '#141c2e';
    ctx.fillRect(boardPadding, boardPadding, canvas.width, canvas.height);

    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= GRID_SIZE; i++) {
        const pos = boardPadding + i * cellSize;
        ctx.beginPath();
        ctx.moveTo(pos, boardPadding);
        ctx.lineTo(pos, boardPadding + canvas.height);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(boardPadding, pos);
        ctx.lineTo(boardPadding + canvas.width, pos);
        ctx.stroke();
    }
    ctx.restore();

    const gx = boardPadding + CENTER_GOAL.c * cellSize;
    const gy = boardPadding + CENTER_GOAL.r * cellSize;
    ctx.save();
    ctx.fillStyle = 'rgba(251, 191, 36, 0.14)';
    ctx.fillRect(gx + 1, gy + 1, cellSize - 2, cellSize - 2);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(gx + 1, gy + 1, cellSize - 2, cellSize - 2);
    ctx.fillStyle = '#fbbf24';
    ctx.font = `bold ${Math.floor(cellSize * 0.52)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★', gx + cellSize / 2, gy + cellSize / 2 + 1);
    ctx.restore();

    if (isMyTurn && !dragState.active && players[myKey]) {
        const myPlayerObj = players[myKey];
        const myLockedStepColor = getDefaultSlotColor(myPlayerObj, room.mode);
        const validMoves = getValidPawnMoves(myPlayerObj, players, walls, room.mode);
        validMoves.forEach(m => {
            ctx.save();
            ctx.fillStyle = myLockedStepColor;
            ctx.globalAlpha = 0.42;
            ctx.beginPath();
            ctx.arc(boardPadding + m.c * cellSize + cellSize / 2, boardPadding + m.r * cellSize + cellSize / 2, cellSize * 0.16, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        });
    }

    walls.forEach(w => {
        const ownerKey = String(w.owner || '').toLowerCase();
        const ownerPlayer = players[ownerKey] || Object.values(players).find(
            pl => pl && String(pl.username || '').toLowerCase() === ownerKey
        );
        drawWallShape(w.r, w.c, w.orientation, getPlayerBallColor(ownerPlayer), 1.0);
    });

    if (dragState.active && dragState.hoverWr >= 0 && dragState.hoverWc >= 0) {
        const myBallColor = getPlayerBallColor(players[myKey]);
        drawWallShape(dragState.hoverWr, dragState.hoverWc, dragState.orientation, dragState.isValid ? myBallColor : '#f43f5e', 0.75);
    }

    Object.values(players).filter(Boolean).forEach(p => {
        const cx = boardPadding + p.c * cellSize + cellSize / 2;
        const cy = boardPadding + p.r * cellSize + cellSize / 2;
        const equippedSkin = getEquippedSkinObj(p);

        if (equippedSkin) {
            ctx.save();
            ctx.filter = getSkinFilterCss(p);
            ctx.font = `${Math.floor(cellSize * 0.68)}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(equippedSkin.icon, cx, cy + 1);
            ctx.restore();
                    } else {
                ctx.beginPath();
                ctx.arc(cx, cy, cellSize * 0.35, 0, Math.PI * 2);
                ctx.fillStyle = getPlayerBallColor(p);
                ctx.fill();
            }
        });
    drawPlayerEmojiPopups(players);
}

function syncWallButtonsColor(myPlayer) {
    const color = getPlayerBallColor(myPlayer);
    const barH = document.querySelector('#drag-wall-h > div:first-child');
    const barV = document.querySelector('#drag-wall-v > div:first-child');
    if (barH) barH.style.backgroundColor = color;
    if (barV) barV.style.backgroundColor = color;
}

function drawWallShape(wr, wc, orientation, color, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;

    const thickness = Math.max(5, Math.floor(cellSize * 0.14));
    const length = cellSize * 2 - 4;

    if (orientation === 'H') {
        ctx.beginPath();
        ctx.roundRect(boardPadding + wc * cellSize + 2, boardPadding + (wr + 1) * cellSize - thickness / 2, length, thickness, 3);
        ctx.fill();
    } else {
        ctx.beginPath();
        ctx.roundRect(boardPadding + (wc + 1) * cellSize - thickness / 2, boardPadding + wr * cellSize + 2, thickness, length, 3);
        ctx.fill();
    }
    ctx.restore();
}

// ============================================================================
// 10. INTERAKSI KLIK KOTAK (JALAN) & DRAG-AND-DROP DINDING
// ============================================================================
canvas.addEventListener('pointerdown', async (e) => {
    if (!currentRoomData || currentRoomData.status !== 'playing') return;
    const myKey = currentUser.username.toLowerCase();

    if (isRelicHunterMode(currentRoomData.mode)) {
        if (isRelicMoveBusy) return;
        const me = currentRoomData.matchPlayers?.[myKey];
        if (!me) return;

        const rect = canvas.getBoundingClientRect();
        const col = Math.floor((e.clientX - rect.left - boardPadding) / cellSize);
        const row = Math.floor((e.clientY - rect.top - boardPadding) / cellSize);

        const allMatchPlayers = currentRoomData.matchPlayers || {};
        const validMoves = getValidPawnMoves(me, allMatchPlayers, currentRoomData.walls || [], 'Relic Hunter');
        if (!validMoves.some(m => m.r === row && m.c === col)) return;

        isRelicMoveBusy = true;
        try {
            let currentRelics = Array.isArray(currentRoomData.playerRelics?.[myKey])
                ? currentRoomData.playerRelics[myKey].map(item => ({ r: item.r, c: item.c }))
                : [];

            const hitIdx = currentRelics.findIndex(item => item.r === row && item.c === col);
            const hitRelic = hitIdx !== -1;

            let gotCoin = false;
            if (hitRelic) {
                currentRelics.splice(hitIdx, 1);
                if (currentRelics.length < 10) {
                    const excludeCoords = buildRelicExcludeList(allMatchPlayers, currentRelics, [{ r: row, c: col }]);
                    currentRelics = [...currentRelics, ...generateRelicCoords(5, excludeCoords)];
                }

                const activePlayerCount = Math.min(
                    4,
                    Math.max(1, Object.values(allMatchPlayers).filter(Boolean).length)
                );
                const chance = RELIC_CHANCE_BY_COUNT[activePlayerCount] ?? 0.5;
                gotCoin = Math.random() < chance;
            }

            const nextCollected = Number(me.collectedCount || 0) + (hitRelic ? 1 : 0);
            const nextRelicCoins = Number(me.relicCoinsEarned || 0) + (hitRelic && gotCoin ? RELIC_COIN_REWARD : 0);

            currentRoomData = {
                ...currentRoomData,
                matchPlayers: {
                    ...allMatchPlayers,
                    [myKey]: {
                        ...me,
                        r: row,
                        c: col,
                        collectedCount: nextCollected,
                        relicCoinsEarned: nextRelicCoins
                    }
                },
                playerRelics: {
                    ...(currentRoomData.playerRelics || {}),
                    [myKey]: currentRelics
                }
            };

            if (!hitRelic) playSfx('move');
            drawBoard();
            renderMatchHUD(currentRoomData);

            const matchSessionKey = `${currentRoomId}_${currentRoomData.matchStartTime || 'fixed'}`;
            const claimKey = `${matchSessionKey}_${myKey}_${nextCollected}_${row}_${col}`;

            await update(ref(db, `rooms/${currentRoomId}`), {
                [`matchPlayers/${myKey}/r`]: row,
                [`matchPlayers/${myKey}/c`]: col,
                [`matchPlayers/${myKey}/collectedCount`]: nextCollected,
                [`matchPlayers/${myKey}/relicCoinsEarned`]: nextRelicCoins,
                [`playerRelics/${myKey}`]: currentRelics
            }).catch(() => {});

            if (hitRelic) {
                if (gotCoin) {
                    playSfx('relic_coin');
                    spawnRelicCoinPopup(row, col, `+${RELIC_COIN_REWARD}`);
                    drawBoard();
                    const tx = await awardRelicCoinsAtomic(myKey, RELIC_COIN_REWARD, claimKey);
                    if (tx.committed && tx.coins !== null) {
                        currentUser = { ...currentUser, coins: tx.coins };
                        updateHeaderUI();
                        showToast(`Harta karun ditemukan! +${RELIC_COIN_REWARD} Koin masuk ke akunmu!`);
                    } else {
                        showToast("Harta karun sudah tercatat sebelumnya.");
                    }
                } else {
                    playSfx('relic_empty');
                    showToast("Harta karun kosong! Koin tidak bertambah.");
                }
            }
        } finally {
            isRelicMoveBusy = false;
        }
        return;
    }

    if (isZombieMode(currentRoomData.mode)) {
        const me = currentRoomData.matchPlayers?.[myKey];
        if (!me) return;

        const rect = canvas.getBoundingClientRect();
        const col = Math.floor((e.clientX - rect.left - boardPadding) / cellSize);
        const row = Math.floor((e.clientY - rect.top - boardPadding) / cellSize);

        const validMoves = getValidPawnMoves(me, currentRoomData.matchPlayers || {}, currentRoomData.walls || [], 'Zombie');
        if (!validMoves.some(m => m.r === row && m.c === col)) return;

        playSfx('move');

        const matchPlayers = { ...(currentRoomData.matchPlayers || {}) };
        const updatedMe = { ...me, r: row, c: col };
        const updates = { [`matchPlayers/${myKey}/r`]: row, [`matchPlayers/${myKey}/c`]: col };

        if (isNearAnyTorch2x2(updatedMe.r, updatedMe.c) && !updatedMe.spottedByTorch) {
            updatedMe.spottedByTorch = true;
            updates[`matchPlayers/${myKey}/spottedByTorch`] = true;
        }
        matchPlayers[myKey] = updatedMe;

        let anyHumanAlive = false;
        Object.entries(matchPlayers).forEach(([k, p]) => {
            if (!p) return;
            const pIsZombie = String(p.role || '').toLowerCase() === 'zombie' || String(p.team || '').toUpperCase() === 'A';
            if (!pIsZombie) {
                const touchingZombie = Object.values(matchPlayers).some(other => {
                    if (!other) return false;
                    const oIsZombie = String(other.role || '').toLowerCase() === 'zombie' || String(other.team || '').toUpperCase() === 'A';
                    return oIsZombie && other.r === p.r && other.c === p.c;
                });

                if (touchingZombie) {
                    if (p.immortalActive) {
                        matchPlayers[k] = { ...p, immortalActive: false };
                        updates[`matchPlayers/${k}/immortalActive`] = false;
                        playSfx('skill');
                        if (k === myKey) showToast("Immortal aktif! Melindungi dari 1 infeksi zombie!");
                        anyHumanAlive = true;
                    } else {
                        matchPlayers[k] = { ...p, role: 'zombie', team: 'A', infectedFromHuman: true, invisUntil: 0, immortalActive: false };
                        updates[`matchPlayers/${k}/role`] = 'zombie';
                        updates[`matchPlayers/${k}/team`] = 'A';
                        updates[`matchPlayers/${k}/infectedFromHuman`] = true;
                        updates[`matchPlayers/${k}/invisUntil`] = 0;
                        updates[`matchPlayers/${k}/immortalActive`] = false;
                        playSfx('infect');
                        if (k === myKey) showToast("Kamu terinfeksi dan menjadi Zombie!", true);
                    }
                } else {
                    anyHumanAlive = true;
                }
            }
        });

        if (!anyHumanAlive) {
            const firstOriginalZombie = Object.values(matchPlayers).find(p => p && p.initialZombie) || Object.values(matchPlayers)[0];
            updates.status = 'finished';
            updates.winner = 'TIM ZOMBIE (MERAH)';
            updates.winnerTeam = 'A';
            updates.winnerUsername = firstOriginalZombie ? firstOriginalZombie.username : 'ZOMBIE';
        }

        currentRoomData = { ...currentRoomData, matchPlayers };
        drawBoard();
        await update(ref(db, `rooms/${currentRoomId}`), updates).catch(() => {});
        return;
    }

    const activeKey = currentRoomData.turnOrder[currentRoomData.turnIndex % currentRoomData.turnOrder.length];
    if (activeKey !== myKey) return showToast("Bukan giliranmu!", true);

    const rect = canvas.getBoundingClientRect();
    const col = Math.floor((e.clientX - rect.left - boardPadding) / cellSize);
    const row = Math.floor((e.clientY - rect.top - boardPadding) / cellSize);

    const validMoves = getValidPawnMoves(currentRoomData.matchPlayers[myKey], currentRoomData.matchPlayers, currentRoomData.walls || []);
    if (validMoves.some(m => m.r === row && m.c === col)) {
        resetAfkTimerForActiveTurn(myKey);
        await executePawnMove(row, col);
    }
});

function setupWallDrag(elementId, orientation) {
    const el = document.getElementById(elementId);

    el.addEventListener('pointerdown', (e) => {
        if (!currentRoomData || currentRoomData.status !== 'playing') return;
        const myKey = currentUser.username.toLowerCase();
        const activeKey = currentRoomData.turnOrder[currentRoomData.turnIndex % currentRoomData.turnOrder.length];
        if (activeKey !== myKey) return showToast("Tunggu giliranmu untuk pasang dinding!", true);

        const me = currentRoomData.matchPlayers[myKey];
        if (!me || me.wallsLeft <= 0) return showToast("Dinding kamu sudah habis (0/10)!", true);

        dragState.active = true;
        dragState.orientation = orientation;
        dragState.hoverWr = -1;
        dragState.hoverWc = -1;
        el.setPointerCapture(e.pointerId);
    });

    el.addEventListener('pointermove', (e) => {
        if (!dragState.active) return;
        const rect = canvas.getBoundingClientRect();
        const thumbLiftPx = Math.max(26, cellSize * 0.85);
        const wc = Math.round((e.clientX - rect.left - boardPadding) / cellSize) - 1;
        const wr = Math.round((e.clientY - thumbLiftPx - rect.top - boardPadding) / cellSize) - 1;

        if (wr >= 0 && wr < GRID_SIZE - 1 && wc >= 0 && wc < GRID_SIZE - 1) {
            dragState.hoverWr = wr;
            dragState.hoverWc = wc;
            dragState.isValid = isValidWallPlacement(
                wr, wc, dragState.orientation, currentRoomData.walls || [], currentRoomData.matchPlayers
            );
        } else {
            dragState.hoverWr = -1;
            dragState.hoverWc = -1;
            dragState.isValid = false;
        }
        drawBoard();
    });

    el.addEventListener('pointerup', async (e) => {
        if (!dragState.active) return;
        const rect = canvas.getBoundingClientRect();
        const thumbLiftPx = Math.max(26, cellSize * 0.85);
        const dropWc = Math.round((e.clientX - rect.left - boardPadding) / cellSize) - 1;
        const dropWr = Math.round((e.clientY - thumbLiftPx - rect.top - boardPadding) / cellSize) - 1;
        const dropValid = (dropWr >= 0 && dropWr < GRID_SIZE - 1 && dropWc >= 0 && dropWc < GRID_SIZE - 1)
            ? isValidWallPlacement(dropWr, dropWc, dragState.orientation, currentRoomData.walls || [], currentRoomData.matchPlayers)
            : false;

        const ori = dragState.orientation;
        dragState.active = false;
        dragState.hoverWr = -1;
        dragState.hoverWc = -1;
        dragState.isValid = false;
        drawBoard();

        if (dropWr >= 0 && dropWc >= 0) {
            if (!dropValid) {
                playSfx('invalid');
                return showToast("Posisi dinding tidak valid atau menutup semua jalur!", true);
            }
            await executePlaceWall(dropWr, dropWc, ori);
        }
    });
}

setupWallDrag('drag-wall-h', 'H');
setupWallDrag('drag-wall-v', 'V');

async function executePawnMove(newR, newC) {
    const myKey = currentUser.username.toLowerCase();
    const roomRef = ref(db, `rooms/${currentRoomId}`);
    const nextTurn = (currentRoomData.turnIndex + 1) % currentRoomData.turnOrder.length;

    playSfx('move');

    const updates = {
        [`matchPlayers/${myKey}/r`]: newR,
        [`matchPlayers/${myKey}/c`]: newC,
        turnIndex: nextTurn
    };

    if (newR === CENTER_GOAL.r && newC === CENTER_GOAL.c) {
        const me = currentRoomData.matchPlayers[myKey];
        const winnerUpper = String(me.username || '').toUpperCase();
        updates.status = 'finished';
        updates.winner = currentRoomData.mode === 'Team Deathmatch' ? `TIM ${me.team} (${winnerUpper})` : winnerUpper;
        updates.winnerTeam = me.team || null;
        updates.winnerUsername = winnerUpper;
    }

    await update(roomRef, updates);
}

async function executePlaceWall(wr, wc, orientation) {
    const myKey = currentUser.username.toLowerCase();
    resetAfkTimerForActiveTurn(myKey);
    const me = currentRoomData.matchPlayers[myKey];
    const currentWalls = currentRoomData.walls || [];
    const nextTurn = (currentRoomData.turnIndex + 1) % currentRoomData.turnOrder.length;

    playSfx('wall');

    const newWall = { r: wr, c: wc, orientation, owner: me.username.toUpperCase() };
    await runTransaction(ref(db, `rooms/${currentRoomId}`), (curr) => {
        if (!curr || curr.status !== 'playing') return curr;
        const currWalls = normalizeWallsList(curr.walls);
        const currPlayers = curr.matchPlayers || {};
        const currMe = currPlayers[myKey];
        if (!currMe || (currMe.wallsLeft ?? 0) <= 0) return curr;
        if (!isValidWallPlacement(wr, wc, orientation, currWalls, currPlayers)) return curr;

        const orderLen = Array.isArray(curr.turnOrder) && curr.turnOrder.length > 0 ? curr.turnOrder.length : 1;
        return {
            ...curr,
            walls: [...currWalls, newWall],
            matchPlayers: {
                ...currPlayers,
                [myKey]: {
                    ...currMe,
                    wallsLeft: currMe.wallsLeft - 1
                }
            },
            turnIndex: ((curr.turnIndex ?? 0) + 1) % orderLen
        };
    });
}

document.getElementById('btn-forfeit-match').addEventListener('click', async () => {
    if (!currentRoomData || currentRoomData.status !== 'playing') return;
    await leaveCurrentRoomSafely();
});

// ============================================================================
// 11. PENYELESAIAN MATCH, TIMER AFK 30 DETIK & OTOMATIS KEMBALI KE LOBBY
// ============================================================================
let rewardClaimed = false;
let afkTimerInterval = null;
let afkRemainingSec = 30;
let afkActivePlayerKey = null;
let afkTimeoutTriggered = false;
let claimedMatchId = null;
let leavePenaltyAppliedForMatch = false;
let autoReturnLobbyTimer = null;
let victoryCountdownInterval = null;
let scheduledFinishSessionKey = null;
let playedFinishAudioSessionKey = null;

function clearVictoryReturnTimers() {
    if (autoReturnLobbyTimer) {
        clearTimeout(autoReturnLobbyTimer);
        autoReturnLobbyTimer = null;
    }
    if (victoryCountdownInterval) {
        clearInterval(victoryCountdownInterval);
        victoryCountdownInterval = null;
    }
}

function stopAfkTimer() {
    if (afkTimerInterval) {
        clearInterval(afkTimerInterval);
        afkTimerInterval = null;
    }
    afkActivePlayerKey = null;
}

function updateAfkBadgeUI(playerKey, sec) {
    const el = document.getElementById(`afk-timer-${playerKey}`);
    if (!el) return;
    el.textContent = `⏰ ${Math.max(0, sec)}s`;
    el.className = `text-[9px] font-mono font-bold mt-1 leading-none ${
        sec <= 10 ? 'text-rose-400 animate-pulse' : 'text-slate-400'
    }`;
}

function resetAfkTimerForActiveTurn(activeKey) {
    afkRemainingSec = 30;
    afkTimeoutTriggered = false;
    updateAfkBadgeUI(activeKey, afkRemainingSec);
}

function syncAfkTimerWithMatch(room) {
    if (!currentUser || !room || room.status !== 'playing' || !Array.isArray(room.turnOrder) || room.turnOrder.length === 0) {
        stopAfkTimer();
        return;
    }

    const activeKey = String(room.turnOrder[room.turnIndex % room.turnOrder.length] || '').toLowerCase();
    if (!activeKey) {
        stopAfkTimer();
        return;
    }

    if (afkActivePlayerKey !== activeKey) {
        stopAfkTimer();
        afkActivePlayerKey = activeKey;
        afkRemainingSec = 30;
        afkTimeoutTriggered = false;
    }

    updateAfkBadgeUI(activeKey, afkRemainingSec);

    if (!afkTimerInterval) {
        afkTimerInterval = setInterval(async () => {
            if (!currentRoomData || currentRoomData.status !== 'playing' || !currentUser) {
                stopAfkTimer();
                return;
            }

            const currTurnKey = String(
                currentRoomData.turnOrder?.[currentRoomData.turnIndex % currentRoomData.turnOrder.length] || ''
            ).toLowerCase();

            if (currTurnKey !== afkActivePlayerKey) {
                stopAfkTimer();
                return;
            }

            afkRemainingSec = Math.max(0, afkRemainingSec - 1);
            updateAfkBadgeUI(afkActivePlayerKey, afkRemainingSec);

            if (afkRemainingSec <= 0 && !afkTimeoutTriggered) {
                afkTimeoutTriggered = true;
                const timedOutKey = afkActivePlayerKey;
                stopAfkTimer();

                if (timedOutKey === currentUser.username.toLowerCase()) {
                    showToast("Waktu AFK habis (30 detik). Kamu keluar dari room.", true);
                    await leaveCurrentRoomSafely();
                }
            }
        }, 1000);
    }
}

async function finishRoomAndReturnAllToLobby(roomIdToDelete) {
    clearVictoryReturnTimers();

    const targetId = roomIdToDelete || currentRoomId;
    scheduledFinishSessionKey = null;
    playedFinishAudioSessionKey = null;
    rewardClaimed = false;
    claimedMatchId = null;
    leavePenaltyAppliedForMatch = false;
    isLeavingRoom = false;
    isRelicMoveBusy = false;

    stopAfkTimer();
    stopRelicRadarLoop();
    stopZombieLoop();
    stopRoomBgm();
    detachRoomEmojiListener();
    cleanupRoomVoiceChat(true);
    clearRoomDisconnectHandlers();

    if (typeof roomListenerUnsub === 'function') {
        roomListenerUnsub();
        roomListenerUnsub = null;
    }

    if (currentRoomId) visitedRoomIds.delete(currentRoomId);
    currentRoomId = null;
    currentRoomData = null;
    lockedArenaDim = null;
    lastLayoutViewportKey = '';

    document.getElementById('relic-hunter-panel')?.remove();
    document.getElementById('victory-modal')?.classList.add('hidden');
    document.getElementById('game-screen')?.classList.add('hidden');
    document.getElementById('main-app')?.classList.remove('hidden');
    syncZombieCssTorches(false);
    setMainNavHidden(false);
    switchMainTab('lobby');
    syncLobbyBgm();

    if (currentUser) {
        update(ref(db, `online/${currentUser.username.toLowerCase()}`), {
            username: currentUser.username.toUpperCase(),
            online: true,
            status: 'lobby',
            lastActiveAt: Date.now()
        }).catch(() => {});
    }

    if (targetId) {
        await deleteRoomCompletely(targetId);
    }
}

function scheduleAutoLobbyReturn(room, matchSessionKey) {
    if (scheduledFinishSessionKey === matchSessionKey && autoReturnLobbyTimer) return;
    scheduledFinishSessionKey = matchSessionKey;
    clearVictoryReturnTimers();

    const targetRoomId = room?.id || currentRoomId;
    let secLeft = 3;
    const modalCountdownEl = document.querySelector('#victory-modal p.text-xs.text-slate-400');
    if (modalCountdownEl) modalCountdownEl.textContent = `Kembali ke lobby otomatis dalam ${secLeft} detik...`;

    victoryCountdownInterval = setInterval(() => {
        secLeft = Math.max(0, secLeft - 1);
        if (modalCountdownEl) {
            modalCountdownEl.textContent = `Kembali ke lobby otomatis dalam ${secLeft} detik...`;
        }
    }, 1000);

    autoReturnLobbyTimer = setTimeout(() => {
        finishRoomAndReturnAllToLobby(targetRoomId);
    }, 3000);
}

async function handleMatchFinished(room) {
    stopAfkTimer();
    if (!currentUser || !room) return;

    const winnerLabel = String(room.winner || room.winnerUsername || 'PEMAIN').toUpperCase();
    document.getElementById('victory-title').textContent = `${winnerLabel} MENANG!`;
    document.getElementById('victory-subtitle').textContent = isZombieMode(room.mode)
        ? (String(room.winnerTeam || '').toUpperCase() === 'A'
            ? "Semua Human berhasil diinfeksi sebelum waktu habis!"
            : "Human berhasil bertahan hingga waktu 1 menit habis!")
        : "Berhasil mencapai Bintang Emas di tengah arena!";
    document.getElementById('victory-modal').classList.remove('hidden');

    const matchSessionKey = `${room.id || currentRoomId || 'room'}_${room.matchStartTime || 'fixed'}`;
    scheduleAutoLobbyReturn(room, matchSessionKey);

        if (playedFinishAudioSessionKey !== matchSessionKey) {
        playedFinishAudioSessionKey = matchSessionKey;

        if (!isRelicHunterMode(room.mode)) {
            const checkKey = currentUser.username.toLowerCase();
            const checkUpper = currentUser.username.toUpperCase();
            const checkMe = room.matchPlayers ? room.matchPlayers[checkKey] : null;
            const checkTeam = checkMe?.team || room.players?.[checkKey]?.team || null;
            const leftMatch = Boolean(room.leftPlayers && room.leftPlayers[checkKey]);

            if (leftMatch) {
                playSfx('lose');
            } else if (isZombieMode(room.mode)) {
                const zWon = String(room.winnerTeam || '').toUpperCase() === 'A';
                const hWon = String(room.winnerTeam || '').toUpperCase() === 'B';
                const wonZombie = (zWon && checkMe?.initialZombie) || (hWon && String(checkMe?.role || '').toLowerCase() === 'human');
                if (wonZombie) playWinSfxFast();
                else playSfx('lose');
            } else {
                const wonNormal = room.mode === 'Team Deathmatch'
                    ? Boolean(room.winnerTeam && checkTeam && String(checkTeam).toUpperCase() === String(room.winnerTeam).toUpperCase())
                    : (String(room.winnerUsername || '').toUpperCase() === checkUpper || String(room.winner || '').toUpperCase() === checkUpper);
                if (wonNormal) playWinSfxFast();
                else playSfx('lose');
            }
        }
    }

    if (rewardClaimed || claimedMatchId === matchSessionKey) return;
    rewardClaimed = true;
    claimedMatchId = matchSessionKey;

    if (isRelicHunterMode(room.mode)) {
        document.getElementById('reward-coins').textContent = `+${formatCompactNumber(0)}`;
        document.getElementById('reward-points').textContent = `+${formatCompactNumber(0)}`;
        return;
    }

    if (leavePenaltyAppliedForMatch) {
        document.getElementById('reward-coins').textContent = `+${formatCompactNumber(0)}`;
        document.getElementById('reward-points').textContent = `-${formatCompactNumber(5)}`;
        return;
    }

    const myKey = currentUser.username.toLowerCase();
    const myUpper = currentUser.username.toUpperCase();
    const me = room.matchPlayers ? room.matchPlayers[myKey] : null;
    const myPlayerEntry = room.players ? room.players[myKey] : null;
    const myTeam = me?.team || myPlayerEntry?.team || null;
    const hasLeftMatch = Boolean(room.leftPlayers && room.leftPlayers[myKey]);

    if (isZombieMode(room.mode)) {
        const zombieTeamWon = String(room.winnerTeam || '').toUpperCase() === 'A';
        const humanTeamWon = String(room.winnerTeam || '').toUpperCase() === 'B';
        const wasInitialZombie = Boolean(me?.initialZombie);
        const wasInfectedFromHuman = Boolean(me?.infectedFromHuman);
        const isCurrentHumanAlive = String(me?.role || '').toLowerCase() === 'human';

        let coinDelta = 0;
        let pointDelta = -5;
        let isZombieWin = false;

        if (!hasLeftMatch && me) {
            if (zombieTeamWon) {
                if (wasInitialZombie) { coinDelta = 1000; pointDelta = 10; isZombieWin = true; }
                else if (wasInfectedFromHuman) { coinDelta = 0; pointDelta = -5; }
            } else if (humanTeamWon) {
                if (isCurrentHumanAlive) { coinDelta = 1000; pointDelta = 10; isZombieWin = true; }
                else { coinDelta = 0; pointDelta = -5; }
            }
        }

        document.getElementById('reward-coins').textContent = `${coinDelta >= 0 ? '+' : '-'}${formatCompactNumber(Math.abs(coinDelta))}`;
        document.getElementById('reward-points').textContent = `${pointDelta >= 0 ? '+' : '-'}${formatCompactNumber(Math.abs(pointDelta))}`;

        try {
            const userRef = ref(db, `users/${myKey}`);
            let committedUser = null;

            const txResult = await runTransaction(userRef, (currData) => {
                if (!currData) return currData;
                if (currData.lastRewardedMatchId === matchSessionKey) return;

                const nextData = {
                    ...currData,
                    lastRewardedMatchId: matchSessionKey,
                    matches: hasLeftMatch ? Number(currData.matches || 0) : Number(currData.matches || 0) + 1,
                    points: Math.max(0, Number(currData.points || 0) + pointDelta)
                };

                if (isZombieWin) {
                    nextData.coins = Number(currData.coins || 0) + coinDelta;
                    nextData.wins = Number(currData.wins || 0) + 1;
                }

                committedUser = nextData;
                return nextData;
            });

            if (txResult.committed && committedUser) {
                currentUser = { ...committedUser, username: String(committedUser.username || myUpper).toUpperCase() };
                updateHeaderUI();
            }
        } catch (err) {
            console.error("Gagal mengupdate reward zombie:", err);
        }
        return;
    }

    const isTeamWinner = Boolean(
        room.winnerTeam && myTeam && String(myTeam).toUpperCase() === String(room.winnerTeam).toUpperCase()
    );
    const isWinner = !hasLeftMatch && (
        room.mode === 'Team Deathmatch'
            ? isTeamWinner
            : (String(room.winnerUsername || '').toUpperCase() === myUpper || String(room.winner || '').toUpperCase() === myUpper)
    );

    const coinDelta = isWinner ? 1000 : 0;
    const pointDelta = isWinner ? 10 : -5;

    document.getElementById('reward-coins').textContent = `${coinDelta >= 0 ? '+' : '-'}${formatCompactNumber(Math.abs(coinDelta))}`;
    document.getElementById('reward-points').textContent = `${pointDelta >= 0 ? '+' : '-'}${formatCompactNumber(Math.abs(pointDelta))}`;

    try {
        const userRef = ref(db, `users/${myKey}`);
        let committedUser = null;

        const txResult = await runTransaction(userRef, (currData) => {
            if (!currData) return currData;
            if (currData.lastRewardedMatchId === matchSessionKey) return;

            const nextData = {
                ...currData,
                lastRewardedMatchId: matchSessionKey,
                matches: hasLeftMatch ? Number(currData.matches || 0) : Number(currData.matches || 0) + 1,
                points: Math.max(0, Number(currData.points || 0) + pointDelta)
            };

            if (isWinner) {
                nextData.coins = Number(currData.coins || 0) + coinDelta;
                nextData.wins = Number(currData.wins || 0) + 1;
            }

            committedUser = nextData;
            return nextData;
        });

        if (txResult.committed && committedUser) {
            currentUser = { ...committedUser, username: String(committedUser.username || myUpper).toUpperCase() };
            updateHeaderUI();
        }
    } catch (err) {
        console.error("Gagal mengupdate reward:", err);
    }
}