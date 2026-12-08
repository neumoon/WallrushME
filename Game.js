import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { 
    getDatabase, ref, set, get, update, remove, onValue, push, onDisconnect, serverTimestamp 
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
const GRID_SIZE = 9; // Arena 9x9 (Index 0 sampai 8)
const CENTER_GOAL = { r: 4, c: 4 }; // Kotak finish Bintang Emas di tengah (4,4)
const ZOMBIE_MATCH_DURATION_SEC = 60;
const ZOMBIE_SKILL_COOLDOWN_SEC = 20;
const ZOMBIE_INVIS_DURATION_MS = 10000;
const ZOMBIE_SPEED_DURATION_MS = 10000;
const ZOMBIE_DETECTOR_DURATION_MS = 3000;
const ZOMBIE_TORCH_COORDS = [
    { r: 0, c: 0 },
    { r: 0, c: GRID_SIZE - 1 },
    { r: GRID_SIZE - 1, c: 0 },
    { r: GRID_SIZE - 1, c: GRID_SIZE - 1 }
];

const SHOP_ITEMS = [
    {
        id: 'crown',
        name: 'Crown',
        icon: '👑',
        price: 10000,
        hueBySlot: [310, 360, 60, 180]
    },
    {
        id: 'diamond',
        name: 'Diamond',
        icon: '💎',
        price: 8000,
        hueBySlot: [160, 210, 270, 360]
    },
    {
        id: 'fire',
        name: 'Fire',
        icon: '🔥',
        price: 5000,
        hueBySlot: [310, 360, 110, 190]
    },
    {
        id: 'snow',
        name: 'Snow',
        icon: '❄️',
        price: 3000,
        hueBySlot: [150, 200, 270, 360]
    }
];

const DEFAULT_SLOT_COLORS = [
    '#ef4444', // Slot 0: Merah
    '#eab308', // Slot 1: Kuning
    '#22c55e', // Slot 2: Hijau
    '#3b82f6'  // Slot 3: Biru
];

const ZOMBIE_SHOP_SKILLS = [
    {
        id: 'invisibility',
        name: 'Invisibility',
        icon: '👻',
        roleLabel: 'Skill Human',
        desc: 'Tidak terlihat musuh 10 detik',
        price: 1000
    },
    {
        id: 'immortal',
        name: 'Immortal',
        icon: '🛡️',
        roleLabel: 'Skill Human',
        desc: 'Menahan 1 infeksi zombie',
        price: 1000
    },
    {
        id: 'speed',
        name: 'Speed',
        icon: '⚡',
        roleLabel: 'Skill Zombie',
        desc: 'Gerak 500ms selama 10 detik',
        price: 1000
    },
    {
        id: 'detector',
        name: 'Detector',
        icon: '📡',
        roleLabel: 'Skill Zombie',
        desc: 'Tampilkan semua Human (!) 3 detik',
        price: 1000
    }
];

function formatPriceLabel(price) {
    const num = Number(price || 0);
    if (Math.abs(num) >= 1000000) {
        const mVal = num / 1000000;
        return `${Number.isInteger(mVal) ? mVal : mVal.toFixed(1).replace(/\.0$/, '')}M`;
    }
    if (Math.abs(num) >= 1000) {
        const kVal = num / 1000;
        return `${Number.isInteger(kVal) ? kVal : kVal.toFixed(1).replace(/\.0$/, '')}K`;
    }
    return `${num}`;
}

let activeShopSubTab = 'skin';

window.switchShopSubTab = (subTab) => {
    activeShopSubTab = subTab === 'skill' ? 'skill' : 'skin';
    const skinBtn = document.getElementById('shop-subtab-skin');
    const skillBtn = document.getElementById('shop-subtab-skill');
    const subtitleEl = document.getElementById('shop-subtitle');

    if (skinBtn && skillBtn) {
        if (activeShopSubTab === 'skin') {
            skinBtn.className = "px-3 py-1 rounded-lg text-xs font-extrabold bg-indigo-600 text-white transition";
            skillBtn.className = "px-3 py-1 rounded-lg text-xs font-extrabold text-slate-400 hover:text-white transition";
        } else {
            skillBtn.className = "px-3 py-1 rounded-lg text-xs font-extrabold bg-rose-600 text-white transition";
            skinBtn.className = "px-3 py-1 rounded-lg text-xs font-extrabold text-slate-400 hover:text-white transition";
        }
    }

    if (subtitleEl) {
        subtitleEl.textContent = activeShopSubTab === 'skin'
            ? "Gunakan koin kemenangan untuk membeli skin eksklusif."
            : "Beli skill Mode Zombie (1 skill = 1000 Koin). Hanya tampil di room Mode Zombie.";
    }

    renderShop();
};

const RELIC_COOLDOWN_MS = 1000;
const RELIC_CHANCE_BY_COUNT = { 1: 0.5, 2: 0.6, 3: 0.7, 4: 0.8 };
let relicRadarRafId = null;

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
    const allIndices = [0, 1, 2, 3]; // Merah, Kuning, Hijau, Biru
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

    const teamMode = isTeamColorMode(mode);
    if (!teamMode) {
        const rawSlot = Number.isInteger(playerObj?.initialSlot)
            ? playerObj.initialSlot
            : (Number.isInteger(playerObj?.slot) ? playerObj.slot : 0);
        return Math.abs(rawSlot) % DEFAULT_SLOT_COLORS.length;
    }

    if (isZombieMode(mode)) {
        const role = String(playerObj?.role || '').toLowerCase();
        if (role === 'zombie') return 0; // Merah
        if (role === 'human') return 3; // Biru
        return 0;
    }

    const teamUpper = playerObj && playerObj.team ? String(playerObj.team).toUpperCase() : '';
    if (teamUpper === 'A') return 0; // Merah
    if (teamUpper === 'B') return 3; // Biru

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
let activeDeviceId = null;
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

    const prevUser = currentUser;
    currentUser = null;
    activeSessionId = null;
    isMarkedOfflineAway = false;

    sessionStorage.removeItem('wallrush_user');
    localStorage.removeItem('wallrush_user');
    localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);

    try {
        stopAfkTimer();
        stopRelicRadarLoop();
        stopZombieLoop();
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

    document.getElementById('game-screen')?.classList.add('hidden');
    document.getElementById('victory-modal')?.classList.add('hidden');
    document.getElementById('invite-popup')?.classList.add('hidden');
    document.getElementById('main-app')?.classList.add('hidden');
    document.getElementById('auth-screen')?.classList.remove('hidden');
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
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
};
const voiceState = {
    active: false,
    roomId: null,
    myKey: null,
    micMode: 'ALL',      // 'ALL' | 'OFF'
    speakerMode: 'ALL',  // 'ALL' | 'OFF'
    vadThreshold: 12
};
let voiceAudioCtx = null;
let voiceRawStream = null;
let voiceTxStream = null;
let voiceMicTrack = null;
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

    if (isSpeaking) {
        speakingPlayerKeys.add(normKey);
    } else {
        speakingPlayerKeys.delete(normKey);
    }

    const domKey = getVoiceCardDomKey(normKey);
    const card = document.getElementById(`player-card-${domKey}`);
    const badge = document.getElementById(`voice-badge-${domKey}`);
    const ring = document.getElementById(`voice-ring-${domKey}`);
    const eq = document.getElementById(`voice-eq-${domKey}`);
    const statusText = document.getElementById(`voice-status-${domKey}`);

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
    if (ring) {
        ring.classList.toggle('hidden', !isSpeaking);
    }
    if (eq) {
        eq.classList.toggle('hidden', !isSpeaking);
        eq.classList.toggle('flex', isSpeaking);
    }
    if (statusText) {
        statusText.textContent = isSpeaking ? 'Berbicara' : '';
        statusText.className = isSpeaking ? 'text-[9px] font-bold text-emerald-400' : 'text-[9px] text-slate-400';
    }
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
    if (!voiceTxStream) {
        voiceTxStream = new MediaStream();
    }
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
            voiceTxStream.addTrack(voiceMicTrack);

            for (const entry of voicePeers.values()) {
                attachVoiceTrackToPeer(entry.pc);
            }

            voiceSourceNode = voiceAudioCtx.createMediaStreamSource(voiceRawStream);
            voiceAnalyser = voiceAudioCtx.createAnalyser();
            voiceAnalyser.fftSize = 256;
            voiceAnalyser.smoothingTimeConstant = 0.55;
            voiceSourceNode.connect(voiceAnalyser);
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
    const senders = pc.getSenders();
    for (const track of voiceTxStream.getAudioTracks()) {
        if (!senders.some(s => s.track && s.track.id === track.id)) {
            pc.addTrack(track, voiceTxStream);
        }
    }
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
        if (!canHear) {
            setVoiceSpeakingIndicator(pid, false);
        }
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
        polite: String(voiceState.myKey) > k
    };

    attachVoiceTrackToPeer(pc);

    pc.onicecandidate = (ev) => {
        if (ev.candidate) {
            sendVoiceSignal({ type: 'ice', to: k, candidate: ev.candidate.toJSON() });
        }
    };

    pc.ontrack = (ev) => {
        if (ev.streams && ev.streams[0]) {
            entry.audioEl.srcObject = ev.streams[0];
        } else {
            entry.remoteStream.addTrack(ev.track);
            entry.audioEl.srcObject = entry.remoteStream;
        }
        entry.audioEl.muted = voiceState.speakerMode !== 'ALL';
        if (voiceState.speakerMode === 'ALL') {
            entry.audioEl.play().catch(() => {});
        }
    };

    pc.onnegotiationneeded = async () => {
        if (String(voiceState.myKey) < k) {
            await sendVoiceOffer(k, entry);
        }
    };

    voicePeers.set(k, entry);
    return entry;
}

async function sendVoiceOffer(peerKey, entry) {
    if (!entry || !entry.pc || entry.makingOffer || entry.pc.signalingState !== 'stable') return;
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

    const removeProcessedSignal = () => {
        if (signalNodeKey && voiceState.roomId) {
            remove(ref(db, `rooms/${voiceState.roomId}/voiceSignaling/${signalNodeKey}`)).catch(() => {});
        }
    };

    if (msg.type === 'join') {
        const entry = ensureVoicePeer(fromKey);
        if (entry && String(voiceState.myKey) < fromKey) {
            await sendVoiceOffer(fromKey, entry);
        }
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
        return;
    }

    const entry = ensureVoicePeer(fromKey);
    if (!entry || !entry.pc) return;

    if (msg.type === 'offer' && msg.sdp) {
        const collision = entry.makingOffer || entry.pc.signalingState !== 'stable';
        if (collision && !entry.polite) {
            removeProcessedSignal();
            return;
        }
        try {
            attachVoiceTrackToPeer(entry.pc);
            await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            const answer = await entry.pc.createAnswer();
            await entry.pc.setLocalDescription(answer);
            await sendVoiceSignal({ type: 'answer', to: fromKey, sdp: entry.pc.localDescription });
        } catch (e) {}
        removeProcessedSignal();
    } else if (msg.type === 'answer' && msg.sdp) {
        try {
            if (entry.pc.signalingState === 'have-local-offer') {
                await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            }
        } catch (e) {}
        removeProcessedSignal();
    } else if (msg.type === 'ice' && msg.candidate) {
        try {
            await entry.pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
        } catch (e) {}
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
    await set(myStatusRef, {
        speaking: false,
        micMode: voiceState.micMode,
        ts: Date.now()
    });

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

    const matchPlayers = currentRoomData?.matchPlayers || {};
    Object.keys(matchPlayers).forEach((otherKey) => {
        const k = String(otherKey).toLowerCase();
        if (k && k !== myKey && myKey < k) {
            const pEntry = ensureVoicePeer(k);
            if (pEntry) sendVoiceOffer(k, pEntry);
        }
    });
}

function cleanupRoomVoiceChat(notifyLeave = true) {
    const prevRoomId = voiceState.roomId;
    const prevMyKey = voiceState.myKey;

    if (notifyLeave && voiceState.active) {
        sendVoiceSignal({ type: 'leave' });
    }
    voiceState.active = false;
    voiceState.roomId = null;
    speakingPlayerKeys.clear();
    seenVoiceSignalIds.clear();

    if (voiceVadInterval) {
        clearInterval(voiceVadInterval);
        voiceVadInterval = null;
    }
    if (typeof voiceStatusUnsub === 'function') {
        voiceStatusUnsub();
        voiceStatusUnsub = null;
    }
    if (typeof voiceSignalingUnsub === 'function') {
        voiceSignalingUnsub();
        voiceSignalingUnsub = null;
    }
    if (voiceStatusDisconnectRef) {
        try { voiceStatusDisconnectRef.cancel(); } catch (e) {}
        voiceStatusDisconnectRef = null;
    }
    if (prevRoomId && prevMyKey) {
        remove(ref(db, `rooms/${prevRoomId}/voiceStatus/${prevMyKey}`)).catch(() => {});
        get(ref(db, `rooms/${prevRoomId}/voiceSignaling`)).then((sigSnap) => {
            if (!sigSnap.exists()) return;
            Object.entries(sigSnap.val()).forEach(([sigKey, sigVal]) => {
                const fromK = String(sigVal?.from || '').toLowerCase();
                const toK = String(sigVal?.to || '').toLowerCase();
                if (fromK === prevMyKey || toK === prevMyKey) {
                    remove(ref(db, `rooms/${prevRoomId}/voiceSignaling/${sigKey}`)).catch(() => {});
                }
            });
        }).catch(() => {});
    }

    for (const entry of voicePeers.values()) {
        try { entry.pc.close(); } catch (e) {}
        if (entry.audioEl && entry.audioEl.parentNode) {
            entry.audioEl.parentNode.removeChild(entry.audioEl);
        }
    }
    voicePeers.clear();

    if (voiceSourceNode) {
        try { voiceSourceNode.disconnect(); } catch (e) {}
        voiceSourceNode = null;
    }
    voiceAnalyser = null;

    if (voiceMicTrack) {
        try { voiceMicTrack.stop(); } catch (e) {}
        voiceMicTrack = null;
    }
    if (voiceRawStream) {
        voiceRawStream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
        voiceRawStream = null;
    }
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
            if (String(voiceState.myKey) < peerKey) {
                await sendVoiceOffer(peerKey, entry);
            }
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
        isError ? 'bg-rose-600 border-rose-400 text-white' : 'bg-indigo-600 border-indigo-400 text-white'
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

window.switchMainTab = (tabName) => {
    ['lobby', 'ranking', 'shop', 'profile', 'waiting-room'].forEach(t => {
        document.getElementById(`tab-${t}`).classList.add('hidden');
    });
    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.classList.remove('text-indigo-400');
        btn.classList.add('text-slate-400');
    });

    const dockEl = document.getElementById('lobby-online-dock');

    if (currentRoomId && currentRoomData && currentRoomData.status === 'waiting') {
        document.getElementById('tab-waiting-room').classList.remove('hidden');
        if (dockEl) dockEl.classList.remove('hidden');
        syncLobbyDockMode();
        const lobbyNav = document.getElementById('nav-lobby');
        if (lobbyNav) {
            lobbyNav.classList.remove('text-slate-400');
            lobbyNav.classList.add('text-indigo-400');
        }
        return;
    }

    document.getElementById(`tab-${tabName}`).classList.remove('hidden');

    if (dockEl) {
        dockEl.classList.toggle('hidden', tabName !== 'lobby');
    }
    syncLobbyDockMode();

    const activeNav = document.getElementById(`nav-${tabName}`);
    if (activeNav) {
        activeNav.classList.remove('text-slate-400');
        activeNav.classList.add('text-indigo-400');
    }

    if (tabName === 'ranking') loadLeaderboard();
    if (tabName === 'shop') renderShop();
    if (tabName === 'profile') renderProfile();
};

// ============================================================================
// 4. SISTEM AUTHENTIKASI (LOGIN, REGISTER, LUPA PASSWORD - FIREBASE RTDB)
//    Aturan: Username 1-7 karakter (HURUF BESAR), Password 1-7 karakter (huruf kecil)
// ============================================================================
document.getElementById('form-register').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('reg-username').value.trim().toUpperCase();
    const password = document.getElementById('reg-password').value.toLowerCase();
    const pin = document.getElementById('reg-pin').value.trim();

    if (username.length < 1 || username.length > 7) {
        return showToast("Username harus 1 sampai 7 karakter!", true);
    }
    if (!/^[A-Z0-9_]+$/.test(username)) {
        return showToast("Username hanya boleh huruf, angka, dan underscore!", true);
    }
    if (password.length < 1 || password.length > 7) {
        return showToast("Password harus 1 sampai 7 karakter!", true);
    }
    if (!/^\d{6}$/.test(pin)) {
        return showToast("PIN harus tepat 6 digit angka!", true);
    }

    const userRef = ref(db, `users/${username.toLowerCase()}`);
    const snap = await get(userRef);
    if (snap.exists()) {
        return showToast("Username sudah digunakan!", true);
    }

    const newUser = {
        username: username,
        password: password,
        pin: pin,
        coins: 200,
        points: 0,
        wins: 0,
        matches: 0,
        equippedSkin: 'classic',
        ownedSkins: ['classic']
    };

    await set(userRef, newUser);
    showToast("Pendaftaran berhasil! Silakan login.");
    switchAuthTab('login');
    document.getElementById('login-username').value = username;
});

document.getElementById('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const usernameInput = document.getElementById('login-username').value.trim().toUpperCase();
    const passwordInput = document.getElementById('login-password').value.toLowerCase();

    if (usernameInput.length < 1 || usernameInput.length > 7) {
        return showToast("Username harus 1 sampai 7 karakter!", true);
    }
    if (passwordInput.length < 1 || passwordInput.length > 7) {
        return showToast("Password harus 1 sampai 7 karakter!", true);
    }

    const userRef = ref(db, `users/${usernameInput.toLowerCase()}`);
    const snap = await get(userRef);

    if (!snap.exists()) {
        return showToast("Username tidak ditemukan!", true);
    }

    const userData = snap.val();
    if (userData.password.toLowerCase() !== passwordInput) {
        return showToast("Password salah!", true);
    }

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

    if (username.length < 1 || username.length > 7) {
        return showToast("Username harus 1 sampai 7 karakter!", true);
    }
    if (newPass.length < 1 || newPass.length > 7) {
        return showToast("Password baru harus 1 sampai 7 karakter!", true);
    }

    const userRef = ref(db, `users/${username.toLowerCase()}`);
    const snap = await get(userRef);

    if (!snap.exists()) {
        return showToast("Username tidak ditemukan!", true);
    }

    const userData = snap.val();
    if (userData.pin !== pin) {
        return showToast("PIN 6 angka tidak cocok!", true);
    }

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

    const userRef = ref(db, `users/${myKey}`);
    onValue(userRef, (snap) => {
        if (!currentUser || currentUser.username.toLowerCase() !== myKey) return;
        if (snap.exists()) {
            const val = snap.val();
            val.username = val.username.toUpperCase();
            currentUser = val;
            updateHeaderUI();
        }
    });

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

    const isPageActivelyVisible = () => {
        return document.visibilityState === 'visible' && navigator.onLine !== false;
    };

    const syncOnlinePresence = () => {
        if (!currentUser || isMarkedOfflineAway || !isPageActivelyVisible()) return;
        const payload = buildPresencePayload();
        update(onlineRef, payload).catch(() => {
            set(onlineRef, payload).catch(() => {});
        });
    };

    const activateOnlinePresence = () => {
        if (!currentUser || !isPageActivelyVisible()) return;
        isMarkedOfflineAway = false;
        onDisconnect(onlineRef).remove().catch(() => {});
        syncOnlinePresence();
    };

    activateOnlinePresence();

    onValue(ref(db, '.info/connected'), (connSnap) => {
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
            if (!isMarkedOfflineAway && isPageActivelyVisible()) {
                syncOnlinePresence();
            }
        }, 15000);
    };

    startHeartbeatTimer();

    if (!window.visibilitySyncBound) {
        window.visibilitySyncBound = true;
        clearTimeout(window.awayOfflineTimer);

        window.addEventListener('offline', () => {
            if (!currentUser) return;
            performAutoLogout("Perangkat sedang offline. Akun otomatis logout.");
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
                }
            } else if (document.visibilityState === 'hidden') {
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
    switchMainTab('lobby');
}

function updateHeaderUI() {
    if (!currentUser) return;
    document.getElementById('header-username').textContent = currentUser.username.toUpperCase();
    document.getElementById('header-coins').textContent = currentUser.coins;
    document.getElementById('header-points').textContent = currentUser.points;
}

document.getElementById('btn-logout').addEventListener('click', async () => {
    clearInterval(window.onlineHeartbeatTimer);
    clearTimeout(window.awayOfflineTimer);
    if (currentUser) {
        try {
            await remove(ref(db, `online/${currentUser.username.toLowerCase()}`));
        } catch (err) {}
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
    currentUser = { ...currentUser, points: nextPoints };
    updateHeaderUI();
    update(ref(db, `users/${myKey}`), { points: nextPoints }).catch(() => {});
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
        await update(uRef, { points: nextPoints });
        currentUser = { ...uData, points: nextPoints };
        updateHeaderUI();
    } catch (err) {
        console.error("Gagal memotong poin keluar room:", err);
    }
}

function buildTeamAutoWinPatchIfNeeded(room, remainingMatchEntries, exitingKey) {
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
            remove(ref(db, `rooms/${roomIdToLeave}/voiceSignaling`)).catch(() => {});
            remove(ref(db, `rooms/${roomIdToLeave}/voiceStatus`)).catch(() => {});
            remove(ref(db, `rooms/${roomIdToLeave}`)).catch(() => {});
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
                turnIndex: filteredOrder.length > 0 ? ((currentRoomData.turnIndex || 0) % filteredOrder.length) : 0
            };

            if (currentRoomData.status === 'playing') {
                patch.leftPlayers = {
                    ...(currentRoomData.leftPlayers || {}),
                    [myKey]: true
                };
            }

            const remainingMatchEntries = Object.entries(matchPlayersObj)
                .filter(([key, p]) => {
                    const k = String(key || '').toLowerCase();
                    return k && k !== myKey && p && p.username;
                })
                .sort((a, b) => (a[1].orderIndex ?? 99) - (b[1].orderIndex ?? 99));

            const autoWinPatch = buildTeamAutoWinPatchIfNeeded(currentRoomData, remainingMatchEntries, myKey);
            if (autoWinPatch) {
                Object.assign(patch, autoWinPatch);
            }

            update(ref(db, `rooms/${roomIdToLeave}`), patch).catch(() => {});
            remove(ref(db, `rooms/${roomIdToLeave}/players/${myKey}`)).catch(() => {});
            remove(ref(db, `rooms/${roomIdToLeave}/matchPlayers/${myKey}`)).catch(() => {});
        }
    }
}

if (!window.appUnloadBound) {
    window.appUnloadBound = true;
    window.addEventListener('pagehide', () => {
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
    if (snap.exists()) {
        loginSuccess(snap.val());
    } else {
        await performAutoLogout("");
    }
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
    const handleCreateRoom = async (e) => {
        if (e) e.preventDefault();
        if (!currentUser) {
            return showToast("Sesi login belum aktif, silakan login ulang!", true);
        }

        if (createRoomBtn.dataset.busy === '1') return;
        createRoomBtn.dataset.busy = '1';
        const originalText = createRoomBtn.textContent;
        createRoomBtn.textContent = "Membuat...";

        const withTimeout = (promise, ms = 7000) => Promise.race([
            promise,
            new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout koneksi Firebase")), ms))
        ]);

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

            const roomObj = {
                id: roomId,
                name: roomName,
                mode: selectedCreateMode,
                maxPlayers: maxPlayers,
                host: currentUser.username,
                status: 'waiting',
                players: {
                    [currentUser.username.toLowerCase()]: hostPlayerEntry
                }
            };

            await withTimeout(set(newRoomRef, roomObj));
            await withTimeout(joinRoom(roomId));
        } catch (err) {
            console.error("Gagal membuat room:", err);
            showToast("Gagal membuat room: " + (err.message || "Cek koneksi/rules Firebase"), true);
        } finally {
            createRoomBtn.dataset.busy = '0';
            createRoomBtn.textContent = originalText;
        }
    };

    createRoomBtn.addEventListener('click', handleCreateRoom);
}

function listenLobbyRooms() {
    onValue(ref(db, 'rooms'), (snap) => {
        const container = document.getElementById('room-list-container');
        const badge = document.getElementById('room-count-badge');
        if (!container || !badge) return;
        container.innerHTML = '';

        if (!snap.exists()) {
            badge.textContent = '0 Room';
            container.innerHTML = '<div class="text-center py-6 text-slate-500 text-xs">Belum ada room aktif. Buat room sekarang!</div>';
            return;
        }

        const rooms = Object.values(snap.val()).filter(r => r.status === 'waiting');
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
    currentRoomData = room;
    visitedRoomIds.add(roomId);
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
    const dockEl = document.getElementById('lobby-online-dock');
    if (dockEl) dockEl.classList.remove('hidden');
    syncLobbyDockMode();
    if (room.status === 'waiting') {
        renderWaitingRoom(room);
    }

    if (roomListenerUnsub) roomListenerUnsub();
    roomListenerUnsub = onValue(roomRef, (roomSnap) => {
        if (!roomSnap.exists()) {
            const wasFinishedMatch = currentRoomData?.status === 'finished';
            const wasEmptyRoom = !currentRoomData
                || (
                    Object.keys(currentRoomData.players || {}).length === 0
                    && Object.keys(currentRoomData.matchPlayers || {}).length === 0
                );
            document.getElementById('victory-modal')?.classList.add('hidden');
            document.getElementById('game-screen')?.classList.add('hidden');
            document.getElementById('main-app')?.classList.remove('hidden');
            exitRoomCleanup();
            switchMainTab('lobby');
            if (!wasFinishedMatch && wasEmptyRoom && !isLeavingRoom) {
                showToast("Room telah dihapus karena tidak ada pemain tersisa.", true);
            }
            return;
        }

        const prevHost = String(currentRoomData?.host || '').toUpperCase();
        const latestRoom = { id: roomSnap.key || roomId, ...roomSnap.val() };
        currentRoomData = latestRoom;
        const nextHost = String(currentRoomData?.host || '').toUpperCase();

        const myKey = currentUser.username.toLowerCase();
        const hasAnyPlayersNode = Boolean(latestRoom.players && Object.keys(latestRoom.players).length > 0);
        const hasAnyMatchNode = Boolean(latestRoom.matchPlayers && Object.keys(latestRoom.matchPlayers).length > 0);
        const stillInPlayers = Boolean(latestRoom.players && latestRoom.players[myKey]);
        const stillInMatch = Boolean(latestRoom.matchPlayers && latestRoom.matchPlayers[myKey]);
        if (!isLeavingRoom && (hasAnyPlayersNode || hasAnyMatchNode) && !stillInPlayers && !stillInMatch) {
            showToast("Kamu dikeluarkan dari room karena offline melebihi batas waktu.", true);
            exitRoomCleanup();
            return;
        }

        if (prevHost && nextHost && prevHost !== nextHost) {
            showToast(`Status Host berpindah ke ${nextHost}!`);
        }

        if (currentRoomData.status === 'waiting') {
            document.getElementById('victory-modal')?.classList.add('hidden');
            ['lobby', 'ranking', 'shop', 'profile'].forEach(t => {
                document.getElementById(`tab-${t}`).classList.add('hidden');
            });
            document.getElementById('tab-waiting-room').classList.remove('hidden');
            if (dockEl) dockEl.classList.remove('hidden');
            syncLobbyDockMode();
            renderWaitingRoom(currentRoomData);
        } else if (currentRoomData.status === 'playing') {
            startOrUpdateMatchScreen(currentRoomData);
        } else if (currentRoomData.status === 'finished' && currentRoomData.winner) {
            startOrUpdateMatchScreen(currentRoomData);
        }
    });
}

function renderWaitingRoom(room) {
    document.getElementById('wr-mode-badge').textContent = room.mode;
    document.getElementById('wr-room-title').textContent = room.name;

    const playersList = Object.values(room.players || {}).sort((a, b) => a.slot - b.slot);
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
    document.getElementById('wr-guest-msg').classList.toggle('hidden', isHost);
    if (isRelic && isHost) {
        document.getElementById('wr-guest-msg').classList.add('hidden');
    }
}

let isLeavingRoom = false;

async function leaveCurrentRoomSafely() {
    if (!currentRoomId || !currentUser || isLeavingRoom) return;
    isLeavingRoom = true;

    const roomIdToLeave = currentRoomId;
    const myKey = currentUser.username.toLowerCase();
    const myUpper = currentUser.username.toUpperCase();

    try {
        const snap = await get(ref(db, `rooms/${roomIdToLeave}`));
        if (snap.exists()) {
            const room = snap.val();
            if (room.status === 'playing') {
                await applyLeavePenaltyAsync(room);
            }
            const playersObj = room.players || {};
            const matchPlayersObj = room.matchPlayers || {};

            const remainingMap = new Map();

            Object.entries(playersObj).forEach(([key, p]) => {
                const normKey = String(key || '').toLowerCase();
                const uname = String(p?.username || '').toUpperCase();
                if (normKey && normKey !== myKey && uname && uname !== myUpper) {
                    remainingMap.set(normKey, {
                        key: normKey,
                        username: uname,
                        order: p.slot ?? p.orderIndex ?? 99
                    });
                }
            });

            Object.entries(matchPlayersObj).forEach(([key, p]) => {
                const normKey = String(key || '').toLowerCase();
                const uname = String(p?.username || '').toUpperCase();
                if (normKey && normKey !== myKey && uname && uname !== myUpper && !remainingMap.has(normKey)) {
                    remainingMap.set(normKey, {
                        key: normKey,
                        username: uname,
                        order: p.orderIndex ?? p.slot ?? 99
                    });
                }
            });

            const remainingPool = Array.from(remainingMap.values()).sort((a, b) => a.order - b.order);

            if (remainingPool.length === 0) {
                await remove(ref(db, `rooms/${roomIdToLeave}/voiceSignaling`)).catch(() => {});
                await remove(ref(db, `rooms/${roomIdToLeave}/voiceStatus`)).catch(() => {});
                await remove(ref(db, `rooms/${roomIdToLeave}`));
            } else {
                const isCurrentHost = String(room.host || '').toUpperCase() === myUpper;
                const nextHostUpper = isCurrentHost ? remainingPool[0].username : String(room.host || '').toUpperCase();

                const filteredOrder = Array.isArray(room.turnOrder)
                    ? room.turnOrder.map(k => String(k || '').toLowerCase()).filter(k => k && k !== myKey)
                    : [];

                const roomPatch = {
                    host: nextHostUpper,
                    turnOrder: filteredOrder,
                    turnIndex: filteredOrder.length > 0 ? ((room.turnIndex || 0) % filteredOrder.length) : 0
                };

                const prevLeftPlayers = room.leftPlayers || {};
            const nextLeftPlayers = { ...prevLeftPlayers };
            if (room.status === 'playing') {
                nextLeftPlayers[myKey] = true;
                roomPatch.leftPlayers = nextLeftPlayers;
            }

            const remainingMatchEntries = Object.entries(matchPlayersObj)
                .filter(([key, p]) => {
                    const normKey = String(key || '').toLowerCase();
                    return normKey && normKey !== myKey && p && p.username;
                })
                .sort((a, b) => (a[1].orderIndex ?? 99) - (b[1].orderIndex ?? 99));

            const autoWinPatch = buildTeamAutoWinPatchIfNeeded(room, remainingMatchEntries, myKey);
            if (autoWinPatch) {
                Object.assign(roomPatch, autoWinPatch);
            }

            await update(ref(db, `rooms/${roomIdToLeave}`), roomPatch);

                for (const key of Object.keys(playersObj)) {
                    if (String(key).toLowerCase() === myKey) {
                        await remove(ref(db, `rooms/${roomIdToLeave}/players/${key}`));
                    }
                }

                for (const key of Object.keys(matchPlayersObj)) {
                    if (String(key).toLowerCase() === myKey) {
                        await remove(ref(db, `rooms/${roomIdToLeave}/matchPlayers/${key}`));
                    }
                }
            }
        }
    } catch (err) {
        console.error("Gagal memproses keluar room:", err);
    } finally {
        isLeavingRoom = false;
        exitRoomCleanup();
    }
}

document.getElementById('btn-leave-room').addEventListener('click', async () => {
    await leaveCurrentRoomSafely();
});

let activeRoomDisconnectRefs = [];

function clearRoomDisconnectHandlers() {
    activeRoomDisconnectRefs.forEach((dRef) => {
        try {
            dRef.cancel();
        } catch (err) {}
    });
    activeRoomDisconnectRefs = [];
}

function attachRoomDisconnectHandlers(roomId, playerKey) {
    clearRoomDisconnectHandlers();
    if (!roomId || !playerKey) return;

    const pDisconnect = onDisconnect(ref(db, `rooms/${roomId}/players/${playerKey}`));
    const mpDisconnect = onDisconnect(ref(db, `rooms/${roomId}/matchPlayers/${playerKey}`));

    pDisconnect.remove().catch(() => {});
    mpDisconnect.remove().catch(() => {});

    activeRoomDisconnectRefs = [pDisconnect, mpDisconnect];
}

let isCleaningUpRoom = false;

function exitRoomCleanup() {
    if (isCleaningUpRoom) return;
    isCleaningUpRoom = true;

    try {
        stopAfkTimer();
        stopRelicRadarLoop();
        cleanupRoomVoiceChat(true);

        if (autoReturnLobbyTimer) {
            clearTimeout(autoReturnLobbyTimer);
            autoReturnLobbyTimer = null;
        }
        scheduledFinishSessionKey = null;

        clearRoomDisconnectHandlers();
        if (typeof roomListenerUnsub === 'function') {
            roomListenerUnsub();
            roomListenerUnsub = null;
        }

        const prevRoomId = currentRoomId;
        if (prevRoomId) {
            visitedRoomIds.delete(prevRoomId);
        }

        currentRoomId = null;
        currentRoomData = null;
        lockedArenaDim = null;
        lastLayoutViewportKey = '';

        document.getElementById('victory-modal')?.classList.add('hidden');
        document.getElementById('game-screen')?.classList.add('hidden');
        document.getElementById('main-app')?.classList.remove('hidden');
        syncZombieCssTorches(false);
        switchMainTab('lobby');

        if (currentUser) {
            update(ref(db, `online/${currentUser.username.toLowerCase()}`), {
                username: currentUser.username.toUpperCase(),
                online: true,
                status: 'lobby',
                lastActiveAt: Date.now()
            }).catch(() => {});
        }
    } finally {
        setTimeout(() => {
            isCleaningUpRoom = false;
        }, 120);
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

    if (onlineBadge) {
        onlineBadge.textContent = `${latestOnlineUsers.length} Online`;
    }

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

const ROOM_OFFLINE_TIMEOUT_MS = 50000;

function isPlayerEntryOnline(playerKey, playerObj, presenceMap, nowMs = Date.now()) {
    const k = String(playerKey || '').toLowerCase();
    const u = String(playerObj?.username || '').toLowerCase();
    const lookupKey = k || u;
    if (!lookupKey) return false;

    if (currentUser && lookupKey === String(currentUser.username || '').toLowerCase()) {
        return !isMarkedOfflineAway && navigator.onLine !== false;
    }

    const pres = presenceMap?.[lookupKey] || presenceMap?.[u] || null;
    if (!pres || pres.online === false) return false;

    const lastActive = Number(pres.lastActiveAt || 0);
    if (lastActive <= 0) return true;

    return (nowMs - lastActive) <= ROOM_OFFLINE_TIMEOUT_MS;
}

function cleanupEmptyRoomIfNeeded(roomId, roomData) {
    if (!roomId || !roomData) return false;
    const playersObj = roomData.players || {};
    const matchPlayersObj = roomData.matchPlayers || {};
    const hasPlayers = Object.keys(playersObj).length > 0;
    const hasMatchPlayers = Object.keys(matchPlayersObj).length > 0;

    if (!hasPlayers && !hasMatchPlayers) {
        remove(ref(db, `rooms/${roomId}/voiceSignaling`)).catch(() => {});
        remove(ref(db, `rooms/${roomId}/voiceStatus`)).catch(() => {});
        remove(ref(db, `rooms/${roomId}`)).catch(() => {});
        return true;
    }
    return false;
}

let latestRoomsSnapshotMap = {};

function listenOnlinePlayers() {
    onValue(ref(db, 'rooms'), (roomSnap) => {
        const nextInRoom = new Set();
        const rawRooms = roomSnap.exists() ? roomSnap.val() : {};
        latestRoomsSnapshotMap = rawRooms;

        if (roomSnap.exists()) {
            Object.entries(rawRooms).forEach(([roomId, room]) => {
                if (!room) return;
                if (currentRoomId === roomId) {
                    cleanupEmptyRoomIfNeeded(roomId, room);
                }

                if (room.status === 'finished') return;
                if (room.players && typeof room.players === 'object') {
                    Object.entries(room.players).forEach(([k, p]) => {
                        if (k) nextInRoom.add(String(k).toLowerCase());
                        if (p && p.username) nextInRoom.add(String(p.username).toLowerCase());
                    });
                }
                if (room.matchPlayers && typeof room.matchPlayers === 'object') {
                    Object.entries(room.matchPlayers).forEach(([k, p]) => {
                        if (k) nextInRoom.add(String(k).toLowerCase());
                        if (p && p.username) nextInRoom.add(String(p.username).toLowerCase());
                    });
                }
            });
        }

        activeRoomPlayerKeys = nextInRoom;
        renderLobbyDockUsers();
    });

    onValue(ref(db, 'online'), (snap) => {
        latestOnlinePresenceMap = snap.exists() ? snap.val() : {};
        Object.entries(latestRoomsSnapshotMap || {}).forEach(([roomId, room]) => {
            if (room && currentRoomId === roomId) {
                cleanupEmptyRoomIfNeeded(roomId, room);
            }
        });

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
                const isFresh = lastActive > 0 && (now - lastActive) <= offlineTimeoutMs;
                if (!isFresh) return;

                mergedUsers.set(uname.toLowerCase(), {
                    username: uname,
                    online: true,
                    status: u.status || 'lobby',
                    lastActiveAt: lastActive || now
                });
            });
        }

        latestOnlineUsers.forEach((prevU) => {
            if (!prevU || !prevU.username) return;
            const uname = String(prevU.username).toUpperCase();
            const key = uname.toLowerCase();
            const prevActive = Number(prevU.lastActiveAt || 0);
            const stillWithinTimeout = prevActive > 0 ? (now - prevActive) <= offlineTimeoutMs : true;

            if (uname !== myUpper && activeRoomPlayerKeys.has(key) && stillWithinTimeout && !mergedUsers.has(key)) {
                mergedUsers.set(key, {
                    username: uname,
                    online: true,
                    status: 'in_room',
                    lastActiveAt: prevActive || now
                });
            }
        });

        latestOnlineUsers = Array.from(mergedUsers.values());
        renderLobbyDockUsers();
    });

    clearInterval(window.presenceStaleSweepTimer);
    window.presenceStaleSweepTimer = setInterval(() => {
        const now = Date.now();
        Object.entries(latestRoomsSnapshotMap || {}).forEach(([roomId, room]) => {
            if (room && currentRoomId === roomId) {
                cleanupEmptyRoomIfNeeded(roomId, room);
            }
        });

        if (!currentUser) return;
        const offlineTimeoutMs = 50000;
        const myUpper = currentUser.username.toUpperCase();
        const refreshedUsers = new Map();

        Object.values(latestOnlinePresenceMap || {}).forEach((u) => {
            if (!u || !u.username || u.online === false) return;
            const uname = String(u.username).toUpperCase();
            if (uname === myUpper) return;
            const lastActive = Number(u.lastActiveAt || 0);
            const isFresh = lastActive > 0 && (now - lastActive) <= offlineTimeoutMs;
            if (!isFresh) return;

            refreshedUsers.set(uname.toLowerCase(), {
                username: uname,
                online: true,
                status: u.status || 'lobby',
                lastActiveAt: lastActive
            });
        });

        latestOnlineUsers = Array.from(refreshedUsers.values());
        renderLobbyDockUsers();
    }, 5000);
}

function listenInvites() {
    const myInviteRef = ref(db, `invites/${currentUser.username.toLowerCase()}`);
    onValue(myInviteRef, (snap) => {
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
                <div class="text-[11px] text-slate-400 truncate">${u.wins || 0} Menang • ${u.matches || 0} Main</div>
            </div>
            <div class="col-span-3 text-right font-extrabold text-amber-400 text-sm">${u.points || 0}</div>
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
        speed: Math.max(0, Number(inv.speed || 0)),
        detector: Math.max(0, Number(inv.detector || 0))
    };
}

function renderShop() {
    const grid = document.getElementById('shop-items-grid');
    if (!grid || !currentUser) return;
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
                <div class="text-[11px] text-emerald-400 font-bold mb-1">Dimiliki: ${qtyOwned}</div>
                <div class="text-xs text-amber-400 font-semibold mb-2.5 inline-flex items-center justify-center gap-1"><i class="fas fa-coins text-[11px]"></i><span>${formatPriceLabel(skill.price)}</span></div>
                <button type="button" class="w-full py-2 rounded-xl text-xs font-extrabold transition bg-amber-500 hover:bg-amber-400 text-slate-950">
                    Beli
                </button>
            `;

            card.querySelector('button').addEventListener('click', async () => {
                const userRef = ref(db, `users/${currentUser.username.toLowerCase()}`);
                const snap = await get(userRef);
                const latest = snap.exists() ? snap.val() : currentUser;
                const latestCoins = Number(latest.coins || 0);
                const latestInv = getUserSkillInventory(latest);

                if (latestCoins < skill.price) {
                    return showToast("Koin tidak cukup! Butuh 1000 Koin.", true);
                }

                const nextQty = (latestInv[skill.id] || 0) + 1;
                const nextInv = {
                    ...latestInv,
                    [skill.id]: nextQty
                };

                await update(userRef, {
                    coins: latestCoins - skill.price,
                    zombieSkills: nextInv
                });

                currentUser = {
                    ...latest,
                    coins: latestCoins - skill.price,
                    zombieSkills: nextInv
                };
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
                isOwned
                    ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/40 cursor-default'
                    : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
            }">
                ${isOwned ? 'Sudah Dibeli' : 'Beli'}
            </button>
        `;

        if (!isOwned) {
            card.querySelector('button').addEventListener('click', async () => {
                const userRef = ref(db, `users/${currentUser.username.toLowerCase()}`);
                const snap = await get(userRef);
                const latest = snap.exists() ? snap.val() : currentUser;
                const latestCoins = Number(latest.coins || 0);
                const latestOwned = Array.isArray(latest.ownedSkins) ? latest.ownedSkins : [];

                if (latestOwned.includes(item.id)) {
                    renderShop();
                    return;
                }
                if (latestCoins < item.price) {
                    return showToast("Koin tidak cukup!", true);
                }

                await update(userRef, {
                    coins: latestCoins - item.price,
                    ownedSkins: [...latestOwned, item.id]
                });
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
    const activeColor = DEFAULT_SLOT_COLORS[0];

    const avatar = document.getElementById('profile-avatar');
    avatar.textContent = currentUser.username[0].toUpperCase();
    avatar.style.borderColor = activeColor;
    avatar.style.color = activeColor;

    document.getElementById('profile-username').textContent = currentUser.username.toUpperCase();
    document.getElementById('profile-pin').textContent = currentUser.pin;
    document.getElementById('stat-wins').textContent = currentUser.wins || 0;
    document.getElementById('stat-matches').textContent = currentUser.matches || 0;
    document.getElementById('stat-points').textContent = currentUser.points || 0;

    // Skill tidak ditampilkan di Profile (hanya tampil & digunakan di room Mode Zombie)
    const oldSkillBox = document.getElementById('profile-skill-selector');
    if (oldSkillBox) oldSkillBox.remove();

    let skinBox = document.getElementById('profile-skin-selector');
    if (!skinBox) {
        skinBox = document.createElement('div');
        skinBox.id = 'profile-skin-selector';
        skinBox.className = "mt-4 pt-4 border-t border-slate-800 text-left";
        const logoutBtn = document.getElementById('btn-logout');
        logoutBtn.parentNode.insertBefore(skinBox, logoutBtn);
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
                    isEquipped
                        ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/40'
                        : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                }">
                    ${isEquipped ? 'Dipakai' : 'Pakai'}
                </button>
            </div>
        `;
    }).join('');

    skinBox.innerHTML = `
        <div class="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">Skin Pemain</div>
        <div class="space-y-2 max-h-[184px] overflow-y-auto pr-1" style="touch-action: pan-y;">
            <div class="flex items-center justify-between bg-slate-900/80 border border-slate-800 rounded-xl px-3 py-2">
                <div class="flex items-center gap-2">
                    <span class="w-4 h-4 rounded-full border border-white/30" style="background:linear-gradient(135deg,#ef4444,#eab308,#22c55e,#3b82f6)"></span>
                    <span class="text-xs font-bold text-white">Default Room</span>
                </div>
                <button type="button" id="btn-equip-default" class="px-3 py-1 rounded-lg text-xs font-extrabold transition ${
                    isDefaultEquipped
                        ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/40'
                        : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                }">
                    ${isDefaultEquipped ? 'Dipakai' : 'Pakai'}
                </button>
            </div>
            ${skinRowsHtml}
        </div>
    `;

    const applySkinSelection = async (skinId, labelText) => {
        const userRef = ref(db, `users/${currentUser.username.toLowerCase()}`);
        await update(userRef, { equippedSkin: skinId });
        currentUser = { ...currentUser, equippedSkin: skinId };
        if (currentRoomId) {
            await update(ref(db, `rooms/${currentRoomId}/players/${currentUser.username.toLowerCase()}`), {
                skin: skinId
            }).catch(() => {});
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
    const dirs = [
        { dr: -1, dc: 0 },
        { dr: 1, dc: 0 },
        { dr: 0, dc: -1 },
        { dr: 0, dc: 1 }
    ];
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
        ? [
            { r: wr, c: wc },
            { r: wr, c: wc + 1 },
            { r: wr + 1, c: wc },
            { r: wr + 1, c: wc + 1 }
        ]
        : [
            { r: wr, c: wc },
            { r: wr + 1, c: wc },
            { r: wr, c: wc + 1 },
            { r: wr + 1, c: wc + 1 }
        ];

    for (const cell of affectedCells) {
        if (cell.r < 0 || cell.r >= GRID_SIZE || cell.c < 0 || cell.c >= GRID_SIZE) continue;
        const openDirs = countOpenNeighbors(cell.r, cell.c, testWalls);
        if (openDirs <= 1) return true;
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

        // Hindari memblokir tepat di atas 4 obor sudut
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
    const playersList = Object.values(currentRoomData.players || {}).sort((a, b) => a.slot - b.slot);

    if (isRelicHunterMode(currentRoomData.mode)) {
        if (playersList.length < 1 || playersList.length > 4) {
            return showToast("Mode Relic Hunter membutuhkan 1 sampai 4 pemain!", true);
        }
    } else {
        if (playersList.length < 2) {
            return showToast("Minimal butuh 2 pemain asli untuk mulai!", true);
        }
        if (currentRoomData.mode === 'Team Deathmatch' && playersList.length < 4) {
            return showToast("Mode Team Deathmatch membutuhkan 4 pemain!", true);
        }
    }

    const startPositions = [
        { r: 8, c: 4 },
        { r: 0, c: 4 },
        { r: 4, c: 0 },
        { r: 4, c: 8 }
    ];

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
                speedUntil: 0,
                detectorUntil: 0,
                skill1Count: isZ ? pInv.speed : pInv.invisibility,
                skill2Count: isZ ? pInv.detector : pInv.immortal,
                skill1Key: isZ ? 'speed' : 'invisibility',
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
            matchPlayers: matchPlayers,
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
            turnIndex: 0,
            turnOrder: playersList.map(p => p.username.toLowerCase()),
            walls: [],
            playerRelics: playerRelics,
            matchPlayers: matchPlayers,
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
        turnIndex: 0,
        turnOrder: playersList.map(p => p.username.toLowerCase()),
        walls: [],
        matchPlayers: matchPlayers,
        leftPlayers: {},
        winner: null,
        winnerTeam: null,
        winnerUsername: null
    });
});

// ============================================================================
// 8. LOGIKA GRAPH, DINDING & BFS SHORTEST PATH KE BINTANG EMAS (4,4)
// ============================================================================
function isBlockedByWall(r1, c1, r2, c2, walls) {
    if (!walls || walls.length === 0) return false;
    if (c1 === c2 && Math.abs(r1 - r2) === 1) {
        const topR = Math.min(r1, r2);
        return walls.some(w => w.orientation === 'H' && w.r === topR && (w.c === c1 || w.c === c1 - 1));
    }
    if (r1 === r2 && Math.abs(c1 - c2) === 1) {
        const leftC = Math.min(c1, c2);
        return walls.some(w => w.orientation === 'V' && w.c === leftC && (w.r === r1 || w.r === r1 - 1));
    }
    return true;
}

function getShortestStepsToGoal(startR, startC, walls) {
    if (startR === CENTER_GOAL.r && startC === CENTER_GOAL.c) return 0;

    const visited = Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(false));
    const queue = [{ r: startR, c: startC, dist: 0 }];
    visited[startR][startC] = true;

    const dirs = [
        { dr: -1, dc: 0 },
        { dr: 1, dc: 0 },
        { dr: 0, dc: -1 },
        { dr: 0, dc: 1 }
    ];

    while (queue.length > 0) {
        const curr = queue.shift();
        for (const d of dirs) {
            const nr = curr.r + d.dr;
            const nc = curr.c + d.dc;
            if (nr >= 0 && nr < GRID_SIZE && nc >= 0 && nc < GRID_SIZE && !visited[nr][nc]) {
                if (!isBlockedByWall(curr.r, curr.c, nr, nc, walls)) {
                    if (nr === CENTER_GOAL.r && nc === CENTER_GOAL.c) {
                        return curr.dist + 1;
                    }
                    visited[nr][nc] = true;
                    queue.push({ r: nr, c: nc, dist: curr.dist + 1 });
                }
            }
        }
    }
    return -1;
}

function isValidWallPlacement(wr, wc, orientation, walls, matchPlayers) {
    if (wr < 0 || wr >= GRID_SIZE - 1 || wc < 0 || wc >= GRID_SIZE - 1) return false;

    for (const w of walls) {
        if (w.r === wr && w.c === wc) return false;
        if (w.orientation === orientation) {
            if (orientation === 'H' && w.r === wr && Math.abs(w.c - wc) === 1) return false;
            if (orientation === 'V' && w.c === wc && Math.abs(w.r - wr) === 1) return false;
        }
    }

    const testWalls = [...walls, { r: wr, c: wc, orientation }];
    for (const p of Object.values(matchPlayers)) {
        const steps = getShortestStepsToGoal(p.r, p.c, testWalls);
        if (steps === -1) return false;
    }
    return true;
}

function getValidPawnMoves(myPlayer, allPlayers, walls, modeName = null) {
    const validMoves = [];
    const dirs = [
        { dr: -1, dc: 0 },
        { dr: 1, dc: 0 },
        { dr: 0, dc: -1 },
        { dr: 0, dc: 1 }
    ];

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

    const isOccupied = (r, c) => Object.values(allPlayers).some(p => p.username !== myPlayer.username && p.r === r && p.c === c);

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
// 9. RENDER ARENA 9x9 TANPA PADDING TEPI, HUD ATAS & DRAG-AND-DROP DINDING
// ============================================================================
const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');
let cellSize = 40;
const boardPadding = 0; // Tanpa padding di tepi arena agar kotak penuh maksimal

let dragState = {
    active: false,
    orientation: 'H',
    hoverWr: -1,
    hoverWc: -1,
    isValid: false
};

let lockedArenaDim = null;
let lastLayoutViewportKey = '';

function resizeCanvas() {
    const gameScreen = document.getElementById('game-screen');
    if (gameScreen.classList.contains('hidden')) return;

    const wrapper = document.getElementById('canvas-wrapper');
    const screenW = window.innerWidth;
    const screenH = window.innerHeight;
    const hudEl = document.querySelector('#game-screen > div:first-child');
    const hudH = hudEl ? hudEl.offsetHeight : 110;
    const verticalGapH = 28; // Jarak atas (mt-3) & jarak bawah (mb-3) di sekitar arena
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

    if (currentRoomData && (currentRoomData.status === 'playing' || currentRoomData.status === 'finished')) {
        drawBoard();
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

function isCellLitByTorch2x2(r, c) {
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
    if (String(viewerPlayer.username || '').toUpperCase() === String(targetPlayer.username || '').toUpperCase()) {
        return true;
    }
    if (isPlayerInvisibleToEnemy(targetPlayer, viewerPlayer, nowMs)) {
        return false;
    }
    if (targetPlayer.spottedByTorch || isNearAnyTorch2x2(targetPlayer.r, targetPlayer.c)) {
        return true;
    }
    return isCellVisibleToPlayer3x3(viewerPlayer, targetPlayer.r, targetPlayer.c);
}

function getEnemyAlertMarkersForViewer(viewerPlayer, allPlayers, nowMs = Date.now()) {
    if (!viewerPlayer || !allPlayers) return [];
    const markers = [];
    const seenKeys = new Set();

    const isZombieEntity = (p) =>
        String(p?.role || '').toLowerCase() === 'zombie' || String(p?.team || '').toUpperCase() === 'A';

    const viewerIsZombie = isZombieEntity(viewerPlayer);
    const viewerTeam = String(viewerPlayer.team || '').toUpperCase();
    const detectorActive = viewerIsZombie && Number(viewerPlayer.detectorUntil || 0) > nowMs;

    const teammates = Object.values(allPlayers).filter((p) => {
        if (!p || !p.username) return false;
        const sameRole = isZombieEntity(p) === viewerIsZombie;
        const sameTeam = viewerTeam && String(p.team || '').toUpperCase() === viewerTeam;
        return sameRole || sameTeam;
    });

    Object.values(allPlayers).forEach((enemy) => {
        if (!enemy || !enemy.username) return;
        const enemyUpper = String(enemy.username).toUpperCase();
        if (enemyUpper === String(viewerPlayer.username || '').toUpperCase()) return;

        const enemyIsZombie = isZombieEntity(enemy);
        if (viewerIsZombie === enemyIsZombie) return;

        if (detectorActive && !enemyIsZombie) {
            const key = `${enemyUpper}_${enemy.r}_${enemy.c}`;
            if (!seenKeys.has(key)) {
                seenKeys.add(key);
                markers.push({ r: enemy.r, c: enemy.c, fromDetector: true });
            }
            return;
        }

        if (isPlayerInvisibleToEnemy(enemy, viewerPlayer, nowMs)) return;

        const spottedByTeam = teammates.some((mate) =>
            isCellVisibleToPlayer3x3(mate, enemy.r, enemy.c)
        );

        if (spottedByTeam) {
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

    const nowMs = Date.now();
    const remSec = getZombieRemainingSec(currentRoomData);
    zombieRemainingSec = remSec;

    const matchPlayers = { ...(currentRoomData.matchPlayers || {}) };
    const myKey = currentUser.username.toLowerCase();
    const me = matchPlayers[myKey];

    // Cek waktu habis (1 menit) -> Human menang jika ada human hidup
    if (remSec <= 0) {
        const aliveHumans = Object.values(matchPlayers).filter(p => String(p.role || '').toLowerCase() !== 'zombie');
        if (aliveHumans.length > 0 && String(currentRoomData.host || '').toUpperCase() === currentUser.username.toUpperCase()) {
            await update(ref(db, `rooms/${currentRoomId}`), {
                status: 'finished',
                winner: 'TIM HUMAN (BIRU)',
                winnerTeam: 'B',
                winnerUsername: aliveHumans[0].username
            }).catch(() => {});
        }
        return;
    }

    if (!me) return;

    const updates = {};
    const anyHumanAlive = Object.values(matchPlayers).some(
        p => String(p.role || '').toLowerCase() !== 'zombie' && String(p.team || '').toUpperCase() !== 'A'
    );

    if (!anyHumanAlive && String(currentRoomData.host || '').toUpperCase() === currentUser.username.toUpperCase()) {
        const firstOriginalZombie = Object.values(matchPlayers).find(p => p.initialZombie) || Object.values(matchPlayers)[0];
        updates.status = 'finished';
        updates.winner = 'TIM ZOMBIE (MERAH)';
        updates.winnerTeam = 'A';
        updates.winnerUsername = firstOriginalZombie ? firstOriginalZombie.username : 'ZOMBIE';
    }

    if (Object.keys(updates).length > 0) {
        await update(ref(db, `rooms/${currentRoomId}`), updates).catch(() => {});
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
    if (!zombieTickInterval) {
        zombieTickInterval = setInterval(runZombieRealtimeTick, 250);
    }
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
    const skillId = slotNum === 1
        ? (isZombie ? 'speed' : 'invisibility')
        : (isZombie ? 'detector' : 'immortal');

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
        showToast("Invisibility aktif selama 10 detik!");
    } else if (!isZombie && slotNum === 2) {
        updates[`matchPlayers/${myKey}/immortalActive`] = true;
        showToast("Immortal aktif! Menahan 1 infeksi zombie.");
    } else if (isZombie && slotNum === 1) {
        updates[`matchPlayers/${myKey}/speedUntil`] = nowMs + ZOMBIE_SPEED_DURATION_MS;
        showToast("Speed aktif! Gerak tiap 500ms selama 10 detik.");
    } else if (isZombie && slotNum === 2) {
        updates[`matchPlayers/${myKey}/detectorUntil`] = nowMs + ZOMBIE_DETECTOR_DURATION_MS;
        showToast("Detector aktif! Lokasi semua Human tampil selama 3 detik.");
    }

    await update(ref(db, `rooms/${currentRoomId}`), updates).catch(() => {});

    const latestInv = getUserSkillInventory(currentUser);
    const nextInv = {
        ...latestInv,
        [skillId]: Math.max(0, Number(latestInv[skillId] || 0) - 1)
    };
    currentUser = { ...currentUser, zombieSkills: nextInv };
    update(ref(db, `users/${myKey}`), { zombieSkills: nextInv }).catch(() => {});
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
        startRoomVoiceChat(room.id || currentRoomId);
    } else if (room.status === 'playing' && !voiceState.active) {
        startRoomVoiceChat(room.id || currentRoomId);
    }

    document.getElementById('main-app').classList.add('hidden');
    gameScreen.classList.remove('hidden');
    resizeCanvas();
    renderMatchHUD(room);
    drawBoard();
    syncZombieCssTorches(isZombieMode(room.mode));
    syncZombieLoop(room);
    syncRelicRadarLoop(room);

    if (room.status === 'finished' && typeof room.winner === 'string' && room.winner.trim() !== '') {
        stopZombieLoop();
        handleMatchFinished(room);
    } else {
        if (!autoReturnLobbyTimer) {
            document.getElementById('victory-modal').classList.add('hidden');
        }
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
            s1Name.textContent = isZombie ? 'Speed' : 'Invisibility';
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

        const playersSorted = Object.values(room.matchPlayers || {}).sort((a, b) => a.orderIndex - b.orderIndex);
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
                    <div class="flex items-center gap-1.5 truncate">
                        <span>${pIsZombie ? 'Tim Merah' : 'Tim Biru'}</span>
                        <div id="voice-eq-${domKey}" class="${isSpeakingNow ? 'flex' : 'hidden'} items-end gap-0.5 h-2.5 w-3 shrink-0">
                            <span class="w-0.5 bg-emerald-400 voice-eq-1"></span>
                            <span class="w-0.5 bg-emerald-400 voice-eq-2"></span>
                            <span class="w-0.5 bg-emerald-400 voice-eq-3"></span>
                        </div>
                        <span id="voice-status-${domKey}" class="text-[9px] ${isSpeakingNow ? 'font-bold text-emerald-400' : 'text-slate-400'}">${isSpeakingNow ? 'Berbicara' : ''}</span>
                    </div>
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

        const playersSorted = Object.values(room.matchPlayers || {}).sort((a, b) => a.orderIndex - b.orderIndex);
        const pCount = Math.min(4, Math.max(1, playersSorted.length));
        const chancePct = Math.round((RELIC_CHANCE_BY_COUNT[pCount] || 0.5) * 100);

        const banner = document.getElementById('turn-indicator-banner');
        banner.textContent = `PELUANG KOIN: ${chancePct}% (${pCount} PEMAIN)`;
        banner.className = "text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-500 text-slate-950";

        relicPanel.innerHTML = `
            <div class="text-[11px] text-slate-300 leading-tight w-full">
                <div class="font-bold text-amber-400">Radar Relik 5x5 Aktif</div>
                <div class="text-[10px] text-slate-400">Ambil "?" • Peluang ${chancePct}% (+2 Koin) • Keluar via Menyerah</div>
            </div>
        `;

        playersSorted.forEach(p => {
            const pKey = String(p.username || '').toLowerCase();
            const domKey = getVoiceCardDomKey(pKey);
            const isSpeakingNow = speakingPlayerKeys.has(pKey);
            const ballColor = getPlayerBallColor(p);
            const hudTokenHtml = renderPlayerTokenHtml(p, 'w-3.5 h-3.5', 'text-xs');
            const card = document.createElement('div');
            card.id = `player-card-${domKey}`;
            card.className = `p-1.5 rounded-lg border bg-slate-900/80 border-slate-800 transition-all ${
                isSpeakingNow ? 'ring-1 ring-emerald-400' : ''
            }`;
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
                        <span class="text-[10px] font-extrabold text-amber-300">? ${p.collectedCount || 0}</span>
                    </div>
                </div>
                <div class="text-[9px] text-slate-400 mt-1 flex items-center justify-between gap-1">
                    <span style="color:${ballColor}">Bebas Bergerak</span>
                    <div class="flex items-center gap-1 shrink-0">
                        <div id="voice-eq-${domKey}" class="${isSpeakingNow ? 'flex' : 'hidden'} items-end gap-0.5 h-2.5 w-3">
                            <span class="w-0.5 bg-emerald-400 voice-eq-1"></span>
                            <span class="w-0.5 bg-emerald-400 voice-eq-2"></span>
                            <span class="w-0.5 bg-emerald-400 voice-eq-3"></span>
                        </div>
                        <span id="voice-status-${domKey}" class="text-[9px] ${isSpeakingNow ? 'font-bold text-emerald-400' : 'text-slate-400'}">${isSpeakingNow ? 'Berbicara' : ''}</span>
                    </div>
                </div>
            `;
            hud.appendChild(card);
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
    banner.textContent = isMyTurn ? "GILIRAN KAMU!" : `Giliran: ${activePlayer.username.toUpperCase()}`;
    banner.className = `text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
        isMyTurn ? 'bg-emerald-500 text-slate-950 animate-pulse' : 'bg-slate-800 text-slate-300'
    }`;

    const walls = room.walls || [];
    const playersSorted = Object.values(room.matchPlayers).sort((a, b) => a.orderIndex - b.orderIndex);

    syncWallButtonsColor(myMatchPlayer);

    playersSorted.forEach(p => {
        const ballColor = getPlayerBallColor(p);
        const hudTokenHtml = renderPlayerTokenHtml(p, 'w-3.5 h-3.5', 'text-xs');
        const pKey = String(p.username || '').toLowerCase();
        const isTurn = pKey === activeKey;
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
            ? 'text-[9px] font-mono font-bold text-rose-400 animate-pulse mt-2.5'
            : 'text-[9px] font-mono font-bold text-slate-400 mt-2.5';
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
                        <div id="voice-eq-${domKey}" class="${isSpeakingNow ? 'flex' : 'hidden'} items-end gap-0.5 h-2.5 w-3">
                            <span class="w-0.5 bg-emerald-400 voice-eq-1"></span>
                            <span class="w-0.5 bg-emerald-400 voice-eq-2"></span>
                            <span class="w-0.5 bg-emerald-400 voice-eq-3"></span>
                        </div>
                        <span id="voice-status-${domKey}" class="text-[9px] ${isSpeakingNow ? 'font-bold text-emerald-400' : 'text-slate-400'}">${isSpeakingNow ? 'Berbicara' : ''}</span>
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

    syncAfkTimerWithMatch(room);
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

        for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
                const x = boardPadding + c * cellSize;
                const y = boardPadding + r * cellSize;
                const gap = Math.max(2, Math.floor(cellSize * 0.06));
                const innerX = x + gap / 2;
                const innerY = y + gap / 2;
                const innerSize = cellSize - gap;
                const radius = Math.max(4, Math.floor(cellSize * 0.14));

                ctx.fillStyle = '#141e33';
                ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.roundRect(innerX, innerY, innerSize, innerSize, radius);
                ctx.fill();
                ctx.stroke();
            }
        }

        if (myPlayerObj) {
            const centerX = boardPadding + (myPlayerObj.c + 0.5) * cellSize;
            const centerY = boardPadding + (myPlayerObj.r + 0.5) * cellSize;
            const radarRadius = cellSize * 2.5; // Area 5x5 di sekitar pemain

            // Area radar 5x5 berbentuk bulat
            ctx.save();
            ctx.beginPath();
            ctx.arc(centerX, centerY, radarRadius, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(16, 185, 129, 0.08)';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = 'rgba(52, 211, 153, 0.75)';
            ctx.stroke();

            // Garis sapuan radar bergerak searah jarum jam
            const sweepAngle = ((Date.now() % 2400) / 2400) * Math.PI * 2 - Math.PI / 2;
            const sweepGrad = ctx.createRadialGradient(centerX, centerY, 2, centerX, centerY, radarRadius);
            sweepGrad.addColorStop(0, 'rgba(52, 211, 153, 0.35)');
            sweepGrad.addColorStop(1, 'rgba(16, 185, 129, 0.02)');
            ctx.beginPath();
            ctx.moveTo(centerX, centerY);
            ctx.arc(centerX, centerY, radarRadius, sweepAngle - 0.55, sweepAngle, false);
            ctx.closePath();
            ctx.fillStyle = sweepGrad;
            ctx.fill();

            ctx.beginPath();
            ctx.moveTo(centerX, centerY);
            ctx.lineTo(centerX + Math.cos(sweepAngle) * radarRadius, centerY + Math.sin(sweepAngle) * radarRadius);
            ctx.strokeStyle = '#34d399';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();

            // Tampilkan "?" hanya jika harta karun pemain berada di dalam area 5x5 di sekitar pemain
            myRelics.forEach(item => {
                if (Math.abs(item.r - myPlayerObj.r) <= 2 && Math.abs(item.c - myPlayerObj.c) <= 2) {
                    const qx = boardPadding + (item.c + 0.5) * cellSize;
                    const qy = boardPadding + (item.r + 0.5) * cellSize;
                    ctx.save();
                    ctx.fillStyle = '#fbbf24';
                    ctx.font = `900 ${Math.floor(cellSize * 0.58)}px sans-serif`;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText('?', qx, qy + 1);
                    ctx.restore();
                }
            });

            // Titik langkah bebas di sekitar pemain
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

        // Gambar semua pemain di arena
        Object.values(players).forEach(p => {
            const ballColor = getPlayerBallColor(p);
            const cx = boardPadding + (p.c + 0.5) * cellSize;
            const cy = boardPadding + (p.r + 0.5) * cellSize;
            const radius = cellSize * 0.35;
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
                ctx.arc(cx, cy, radius, 0, Math.PI * 2);
                ctx.fillStyle = ballColor;
                ctx.fill();
            }
        });
        return;
    }

    if (isZombieMode(room.mode)) {
        const myPlayerObj = players[myKey];
        const remSec = getZombieRemainingSec(room);
        const revealProgress = remSec <= 5 ? Math.min(1, Math.max(0, (5 - remSec) / 5)) : 0;

        // Gambar petak arena 9x9
        for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
                const x = boardPadding + c * cellSize;
                const y = boardPadding + r * cellSize;
                const gap = Math.max(2, Math.floor(cellSize * 0.06));
                const innerX = x + gap / 2;
                const innerY = y + gap / 2;
                const innerSize = cellSize - gap;
                const radius = Math.max(4, Math.floor(cellSize * 0.14));

                ctx.fillStyle = '#141e33';
                ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.roundRect(innerX, innerY, innerSize, innerSize, radius);
                ctx.fill();
                ctx.stroke();
            }
        }

        // Gambar dinding labirin putih
        walls.forEach(w => {
            drawWallShape(w.r, w.c, w.orientation, '#ffffff', 1.0);
        });

        // Gambar titik step jalan pada petak yang bisa dilangkahi (merah Zombie / biru Human)
        if (room.status === 'playing' && myPlayerObj) {
            const myIsZombie = String(myPlayerObj.role || '').toLowerCase() === 'zombie' || String(myPlayerObj.team || '').toUpperCase() === 'A';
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

        // Gambar pemain (saat sisa waktu <= 5 detik, semua pemain terlihat jelas di arena)
        const forceRevealAll = remSec <= 5;
        const cellBuckets = new Map();
        Object.values(players).forEach(p => {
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
                if (equippedSkin) {
                    ctx.save();
                    ctx.globalAlpha = tokenAlpha;
                    ctx.filter = getSkinFilterCss(p);
                    ctx.font = `${Math.floor(cellSize * (group.length > 1 ? 0.48 : 0.68))}px sans-serif`;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(equippedSkin.icon, cx, cy + 1);
                    ctx.restore();
                } else {
                    ctx.save();
                    ctx.globalAlpha = tokenAlpha;
                    ctx.beginPath();
                    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
                    ctx.fillStyle = ballColor;
                    ctx.fill();
                    ctx.restore();
                }
            });
        });

        // Overlay gelap gulita total dengan lubang cahaya bulat blur lembut (3x3 pemain & 2x2 obor)
        const darknessAlpha = 1 - revealProgress;
        if (darknessAlpha > 0.005) {
            if (!window.zombieDarkMaskCanvas) {
                window.zombieDarkMaskCanvas = document.createElement('canvas');
            }
            const maskCanvas = window.zombieDarkMaskCanvas;
            if (maskCanvas.width !== canvas.width || maskCanvas.height !== canvas.height) {
                maskCanvas.width = canvas.width;
                maskCanvas.height = canvas.height;
            }
            const mctx = maskCanvas.getContext('2d');
            mctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);

            // Lapisan gelap pekat
            mctx.globalCompositeOperation = 'source-over';
            mctx.filter = 'none';
            mctx.fillStyle = `rgba(2, 6, 23, ${darknessAlpha})`;
            mctx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);

            // Lubang cahaya bulat dengan tepi blur halus (3x3 = radius ~1.45 cellSize, 2x2 = radius ~1.05 cellSize)
            mctx.globalCompositeOperation = 'destination-out';
            mctx.filter = `blur(${Math.max(8, Math.floor(cellSize * 0.32))}px)`;
            mctx.fillStyle = 'rgba(0, 0, 0, 1)';

            ZOMBIE_TORCH_COORDS.forEach(t => {
                const tx = boardPadding + (t.c + 0.5) * cellSize;
                const ty = boardPadding + (t.r + 0.5) * cellSize;
                mctx.beginPath();
                mctx.arc(tx, ty, cellSize * 1.05, 0, Math.PI * 2);
                mctx.fill();
            });

            if (myPlayerObj) {
                const px = boardPadding + (myPlayerObj.c + 0.5) * cellSize;
                const py = boardPadding + (myPlayerObj.r + 0.5) * cellSize;
                mctx.beginPath();
                mctx.arc(px, py, cellSize * 1.45, 0, Math.PI * 2);
                mctx.fill();
            }

            ctx.save();
            ctx.drawImage(maskCanvas, 0, 0);
            ctx.restore();
        }

        // Gambar cahaya hangat obor di atas area obor (kayu + api dirender via CSS)
        ZOMBIE_TORCH_COORDS.forEach(t => {
            const tx = boardPadding + t.c * cellSize + cellSize / 2;
            const ty = boardPadding + t.r * cellSize + cellSize / 2;
            ctx.save();
            const glowRadius = cellSize * 1.1;
            const grad = ctx.createRadialGradient(tx, ty, cellSize * 0.08, tx, ty, glowRadius);
            grad.addColorStop(0, 'rgba(251, 191, 36, 0.38)');
            grad.addColorStop(0.6, 'rgba(245, 158, 11, 0.14)');
            grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(tx, ty, glowRadius, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        });

        syncZombieCssTorches(true);

        // Tanda "!" warna merah untuk lokasi musuh di area penglihatan (atau semua Human saat Detector aktif)
        const alertMarkers = getEnemyAlertMarkersForViewer(myPlayerObj, players, nowMs);
        alertMarkers.forEach(m => {
            const mx = boardPadding + m.c * cellSize + cellSize / 2;
            const my = boardPadding + m.r * cellSize + cellSize / 2;
            ctx.save();
            ctx.fillStyle = '#ef4444';
            ctx.font = `900 ${Math.floor(cellSize * 0.62)}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('!', mx, my);
            ctx.restore();
        });
        return;
    }

    const activeKey = room.turnOrder[room.turnIndex % room.turnOrder.length];
    const isMyTurn = isZombieMode(room.mode)
        ? (room.status === 'playing' && Boolean(players[myKey]))
        : (room.status === 'playing' && activeKey === myKey);

    for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
            const x = boardPadding + c * cellSize;
            const y = boardPadding + r * cellSize;
            const gap = Math.max(2, Math.floor(cellSize * 0.06));
            const innerX = x + gap / 2;
            const innerY = y + gap / 2;
            const innerSize = cellSize - gap;
            const radius = Math.max(4, Math.floor(cellSize * 0.14));

            if (r === CENTER_GOAL.r && c === CENTER_GOAL.c) {
                const goalGrad = ctx.createLinearGradient(innerX, innerY, innerX + innerSize, innerY + innerSize);
                goalGrad.addColorStop(0, '#3b2808');
                goalGrad.addColorStop(1, '#1e1607');
                ctx.fillStyle = goalGrad;
                ctx.strokeStyle = '#f59e0b';
                ctx.lineWidth = 1.8;
            } else {
                const tileGrad = ctx.createLinearGradient(innerX, innerY, innerX, innerY + innerSize);
                tileGrad.addColorStop(0, '#1e293b');
                tileGrad.addColorStop(1, '#131c2e');
                ctx.fillStyle = tileGrad;
                ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
                ctx.lineWidth = 1;
            }

            ctx.beginPath();
            ctx.roundRect(innerX, innerY, innerSize, innerSize, radius);
            ctx.fill();
            ctx.stroke();

            ctx.save();
            ctx.beginPath();
            ctx.roundRect(innerX + 1, innerY + 1, Math.max(0, innerSize - 2), Math.max(0, innerSize - 2), Math.max(2, radius - 1));
            ctx.strokeStyle = r === CENTER_GOAL.r && c === CENTER_GOAL.c
                ? 'rgba(253, 224, 71, 0.28)'
                : 'rgba(255, 255, 255, 0.06)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.restore();

            if (r === CENTER_GOAL.r && c === CENTER_GOAL.c) {
                ctx.fillStyle = '#fbbf24';
                ctx.font = `bold ${Math.floor(cellSize * 0.54)}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText('★', x + cellSize / 2, y + cellSize / 2 + 1);
            }
        }
    }

    if (isMyTurn && !dragState.active && players[myKey]) {
        const myPlayerObj = players[myKey];
        const myIsZombie = isZombieMode(room.mode)
            ? (String(myPlayerObj.role || '').toLowerCase() === 'zombie' || String(myPlayerObj.team || '').toUpperCase() === 'A')
            : false;
        const myLockedStepColor = isZombieMode(room.mode)
            ? (myIsZombie ? '#ef4444' : '#3b82f6')
            : getDefaultSlotColor(myPlayerObj, room.mode);
        const validMoves = getValidPawnMoves(myPlayerObj, players, walls, room.mode);
        validMoves.forEach(m => {
            const cx = boardPadding + m.c * cellSize + cellSize / 2;
            const cy = boardPadding + m.r * cellSize + cellSize / 2;
            ctx.save();
            ctx.fillStyle = myLockedStepColor;
            ctx.globalAlpha = 0.42;
            ctx.beginPath();
            ctx.arc(cx, cy, cellSize * 0.16, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        });
    }

    walls.forEach(w => {
        const ownerKey = String(w.owner || '').toLowerCase();
        const ownerPlayer = players[ownerKey] || Object.values(players).find(
            pl => String(pl.username || '').toLowerCase() === ownerKey
        );
        const wallColor = getPlayerBallColor(ownerPlayer);
        drawWallShape(w.r, w.c, w.orientation, wallColor, 1.0);
    });

    if (dragState.active && dragState.hoverWr >= 0 && dragState.hoverWc >= 0) {
        const myBallColor = getPlayerBallColor(players[myKey]);
        const previewColor = dragState.isValid ? myBallColor : '#f43f5e';
        drawWallShape(dragState.hoverWr, dragState.hoverWc, dragState.orientation, previewColor, 0.75);
    }

    Object.values(players).forEach(p => {
        const ballColor = getPlayerBallColor(p);
        const cx = boardPadding + p.c * cellSize + cellSize / 2;
        const cy = boardPadding + p.r * cellSize + cellSize / 2;
        const radius = cellSize * 0.35;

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
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
            ctx.fillStyle = ballColor;
            ctx.fill();
        }
    });
}

function syncWallButtonsColor(myPlayer) {
    const color = getPlayerBallColor(myPlayer);
    const barH = document.querySelector('#drag-wall-h > div:first-child');
    const barV = document.querySelector('#drag-wall-v > div:first-child');

    if (barH) {
        barH.style.backgroundColor = color;
        barH.style.boxShadow = 'none';
    }
    if (barV) {
        barV.style.backgroundColor = color;
        barV.style.boxShadow = 'none';
    }
}

function drawWallShape(wr, wc, orientation, color, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;

    const thickness = Math.max(5, Math.floor(cellSize * 0.14));
    const length = cellSize * 2 - 4;

    if (orientation === 'H') {
        const x = boardPadding + wc * cellSize + 2;
        const y = boardPadding + (wr + 1) * cellSize - thickness / 2;
        ctx.beginPath();
        ctx.roundRect(x, y, length, thickness, 3);
        ctx.fill();
    } else {
        const x = boardPadding + (wc + 1) * cellSize - thickness / 2;
        const y = boardPadding + wr * cellSize + 2;
        ctx.beginPath();
        ctx.roundRect(x, y, thickness, length, 3);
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
        const me = currentRoomData.matchPlayers?.[myKey];
        if (!me) return;

        const rect = canvas.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const col = Math.floor((px - boardPadding) / cellSize);
        const row = Math.floor((py - boardPadding) / cellSize);

        const validMoves = getValidPawnMoves(me, currentRoomData.matchPlayers || {}, currentRoomData.walls || [], 'Relic Hunter');
        if (!validMoves.some(m => m.r === row && m.c === col)) return;

        const currentRelics = Array.isArray(currentRoomData.playerRelics?.[myKey])
            ? [...currentRoomData.playerRelics[myKey]]
            : [];
        const hitIdx = currentRelics.findIndex(item => item.r === row && item.c === col);

        let nextRelics = currentRelics;
        let gotCoin = false;

        if (hitIdx !== -1) {
            nextRelics.splice(hitIdx, 1);
            if (nextRelics.length < 10) {
                const extras = generateRelicCoords(5, [...nextRelics, { r: row, c: col }]);
                nextRelics = [...nextRelics, ...extras];
            }

            const playerCount = Math.min(4, Math.max(1, Object.keys(currentRoomData.matchPlayers || {}).length));
            const chance = RELIC_CHANCE_BY_COUNT[playerCount] ?? 0.5;
            gotCoin = Math.random() < chance;
        }

        const nextCollected = (Number(me.collectedCount || 0)) + (hitIdx !== -1 ? 1 : 0);
        const updatedMe = { ...me, r: row, c: col, collectedCount: nextCollected };
        const updatedMatchPlayers = { ...(currentRoomData.matchPlayers || {}), [myKey]: updatedMe };
        const updatedPlayerRelics = { ...(currentRoomData.playerRelics || {}), [myKey]: nextRelics };

        currentRoomData = {
            ...currentRoomData,
            matchPlayers: updatedMatchPlayers,
            playerRelics: updatedPlayerRelics
        };
        drawBoard();
        renderMatchHUD(currentRoomData);

        await update(ref(db, `rooms/${currentRoomId}`), {
            [`matchPlayers/${myKey}/r`]: row,
            [`matchPlayers/${myKey}/c`]: col,
            [`matchPlayers/${myKey}/collectedCount`]: nextCollected,
            [`playerRelics/${myKey}`]: nextRelics
        }).catch(() => {});

        if (hitIdx !== -1) {
            if (gotCoin) {
                const userRef = ref(db, `users/${myKey}`);
                const snap = await get(userRef);
                const latestUser = snap.exists() ? snap.val() : currentUser;
                const nextCoins = Number(latestUser.coins || 0) + 2;
                await update(userRef, { coins: nextCoins }).catch(() => {});
                currentUser = { ...latestUser, coins: nextCoins };
                updateHeaderUI();
                showToast("Harta karun ditemukan! +2 Koin masuk ke akunmu!");
            } else {
                showToast("Harta karun kosong! Koin tidak bertambah.");
            }
        }
        return;
    }

    if (isZombieMode(currentRoomData.mode)) {
        const me = currentRoomData.matchPlayers?.[myKey];
        if (!me) return;

        const nowMs = Date.now();
        const isZombie = String(me.role || '').toLowerCase() === 'zombie' || String(me.team || '').toUpperCase() === 'A';
        const speedActive = isZombie && Number(me.speedUntil || 0) > nowMs;
        const stepIntervalMs = speedActive ? 500 : 1000;
        const lastMoveMs = Number(window.lastZombieMoveMs || 0);

        if (nowMs - lastMoveMs < stepIntervalMs) return;

        const rect = canvas.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const col = Math.floor((px - boardPadding) / cellSize);
        const row = Math.floor((py - boardPadding) / cellSize);

        const validMoves = getValidPawnMoves(me, currentRoomData.matchPlayers || {}, currentRoomData.walls || [], 'Zombie');
        if (!validMoves.some(m => m.r === row && m.c === col)) return;

        window.lastZombieMoveMs = nowMs;

        const matchPlayers = { ...(currentRoomData.matchPlayers || {}) };
        let updatedMe = { ...me, r: row, c: col };
        const updates = {
            [`matchPlayers/${myKey}/r`]: row,
            [`matchPlayers/${myKey}/c`]: col
        };

        if (isNearAnyTorch2x2(updatedMe.r, updatedMe.c) && !updatedMe.spottedByTorch) {
            updatedMe.spottedByTorch = true;
            updates[`matchPlayers/${myKey}/spottedByTorch`] = true;
        }

        matchPlayers[myKey] = updatedMe;

        let anyHumanAlive = false;
        Object.entries(matchPlayers).forEach(([k, p]) => {
            const pIsZombie = String(p.role || '').toLowerCase() === 'zombie' || String(p.team || '').toUpperCase() === 'A';
            if (!pIsZombie) {
                const touchingZombie = Object.values(matchPlayers).some(other => {
                    const oIsZombie = String(other.role || '').toLowerCase() === 'zombie' || String(other.team || '').toUpperCase() === 'A';
                    return oIsZombie && other.r === p.r && other.c === p.c;
                });

                if (touchingZombie) {
                    if (p.immortalActive) {
                        matchPlayers[k] = { ...p, immortalActive: false };
                        updates[`matchPlayers/${k}/immortalActive`] = false;
                        if (k === myKey) {
                            showToast("Immortal aktif! Melindungi dari 1 infeksi zombie!");
                        }
                        anyHumanAlive = true;
                    } else {
                        matchPlayers[k] = {
                            ...p,
                            role: 'zombie',
                            team: 'A',
                            infectedFromHuman: true,
                            invisUntil: 0,
                            immortalActive: false
                        };
                        updates[`matchPlayers/${k}/role`] = 'zombie';
                        updates[`matchPlayers/${k}/team`] = 'A';
                        updates[`matchPlayers/${k}/infectedFromHuman`] = true;
                        updates[`matchPlayers/${k}/invisUntil`] = 0;
                        updates[`matchPlayers/${k}/immortalActive`] = false;
                        if (k === myKey) {
                            showToast("Kamu terinfeksi dan menjadi Zombie!", true);
                        }
                    }
                } else {
                    anyHumanAlive = true;
                }
            }
        });

        if (!anyHumanAlive) {
            const firstOriginalZombie = Object.values(matchPlayers).find(p => p.initialZombie) || Object.values(matchPlayers)[0];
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
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    const col = Math.floor((px - boardPadding) / cellSize);
    const row = Math.floor((py - boardPadding) / cellSize);

    const walls = currentRoomData.walls || [];
    const validMoves = getValidPawnMoves(currentRoomData.matchPlayers[myKey], currentRoomData.matchPlayers, walls);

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
        if (me.wallsLeft <= 0) return showToast("Dinding kamu sudah habis (0/10)!", true);

        dragState.active = true;
        dragState.orientation = orientation;
        dragState.hoverWr = -1;
        dragState.hoverWc = -1;
        el.setPointerCapture(e.pointerId);
    });

    el.addEventListener('pointermove', (e) => {
        if (!dragState.active) return;
        const rect = canvas.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;

        const wc = Math.round((px - boardPadding) / cellSize) - 1;
        const wr = Math.round((py - boardPadding) / cellSize) - 1;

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
        const { hoverWr, hoverWc, orientation: ori, isValid } = dragState;
        dragState.active = false;
        dragState.hoverWr = -1;
        dragState.hoverWc = -1;
        drawBoard();

        if (hoverWr >= 0 && hoverWc >= 0) {
            if (!isValid) {
                return showToast("Posisi dinding tidak valid atau menutup semua jalur!", true);
            }
            await executePlaceWall(hoverWr, hoverWc, ori);
        }
    });
}

setupWallDrag('drag-wall-h', 'H');
setupWallDrag('drag-wall-v', 'V');

async function executePawnMove(newR, newC) {
    const myKey = currentUser.username.toLowerCase();
    const roomRef = ref(db, `rooms/${currentRoomId}`);
    const nextTurn = (currentRoomData.turnIndex + 1) % currentRoomData.turnOrder.length;

    const updates = {
        [`matchPlayers/${myKey}/r`]: newR,
        [`matchPlayers/${myKey}/c`]: newC,
        turnIndex: nextTurn
    };

    if (newR === CENTER_GOAL.r && newC === CENTER_GOAL.c) {
        const me = currentRoomData.matchPlayers[myKey];
        const winnerUpper = String(me.username || '').toUpperCase();
        updates.status = 'finished';
        updates.winner = currentRoomData.mode === 'Team Deathmatch'
            ? `TIM ${me.team} (${winnerUpper})`
            : winnerUpper;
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

    const updatedWalls = [...currentWalls, { r: wr, c: wc, orientation, owner: me.username.toUpperCase() }];

    await update(ref(db, `rooms/${currentRoomId}`), {
        walls: updatedWalls,
        [`matchPlayers/${myKey}/wallsLeft`]: me.wallsLeft - 1,
        turnIndex: nextTurn
    });
}

document.getElementById('btn-forfeit-match').addEventListener('click', async () => {
    if (!currentRoomData || currentRoomData.status !== 'playing') return;
    stopRelicRadarLoop();
    if (isRelicHunterMode(currentRoomData.mode)) {
        const roomIdToLeave = currentRoomId;
        const myKey = currentUser.username.toLowerCase();
        exitRoomCleanup();
        if (roomIdToLeave) {
            remove(ref(db, `rooms/${roomIdToLeave}/players/${myKey}`)).catch(() => {});
            remove(ref(db, `rooms/${roomIdToLeave}/matchPlayers/${myKey}`)).catch(() => {});
            remove(ref(db, `rooms/${roomIdToLeave}/playerRelics/${myKey}`)).catch(() => {});
            get(ref(db, `rooms/${roomIdToLeave}`)).then((snap) => {
                if (!snap.exists()) return;
                const rVal = snap.val();
                const remP = Object.keys(rVal.players || {}).filter(k => k.toLowerCase() !== myKey);
                const remMP = Object.keys(rVal.matchPlayers || {}).filter(k => k.toLowerCase() !== myKey);
                if (remP.length === 0 && remMP.length === 0) {
                    remove(ref(db, `rooms/${roomIdToLeave}`)).catch(() => {});
                } else if (String(rVal.host || '').toUpperCase() === currentUser.username.toUpperCase()) {
                    const nextHostKey = remP[0] || remMP[0];
                    const nextHostName = rVal.players?.[nextHostKey]?.username || rVal.matchPlayers?.[nextHostKey]?.username || nextHostKey.toUpperCase();
                    update(ref(db, `rooms/${roomIdToLeave}`), { host: String(nextHostName).toUpperCase() }).catch(() => {});
                }
            }).catch(() => {});
        }
        return;
    }
    await leaveCurrentRoomSafely();
});

// ============================================================================
// 11. PENYELESAIAN MATCH, TIMER AFK 30 DETIK & UPDATE HADIAH KE FIREBASE
// ============================================================================
let rewardClaimed = false;
let afkTimerInterval = null;
let afkRemainingSec = 30;
let afkActivePlayerKey = null;
let afkTimeoutTriggered = false;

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
    el.className = `text-[9px] font-mono font-bold mt-2.5 ${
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

                const myKey = currentUser.username.toLowerCase();
                if (timedOutKey === myKey) {
                    showToast("Waktu AFK habis (30 detik). Kamu keluar dari room.", true);
                    await leaveCurrentRoomSafely();
                }
            }
        }, 1000);
    }
}

let claimedMatchId = null;
let leavePenaltyAppliedForMatch = false;
let autoReturnLobbyTimer = null;
let scheduledFinishSessionKey = null;

async function finishRoomAndReturnAllToLobby(roomIdToDelete) {
    if (autoReturnLobbyTimer) {
        clearTimeout(autoReturnLobbyTimer);
        autoReturnLobbyTimer = null;
    }

    const targetId = roomIdToDelete || currentRoomId;
    scheduledFinishSessionKey = null;
    rewardClaimed = false;
    claimedMatchId = null;
    leavePenaltyAppliedForMatch = false;

    document.getElementById('victory-modal')?.classList.add('hidden');
    document.getElementById('game-screen')?.classList.add('hidden');
    document.getElementById('main-app')?.classList.remove('hidden');
    switchMainTab('lobby');

    exitRoomCleanup();

    if (targetId) {
        await remove(ref(db, `rooms/${targetId}/voiceSignaling`)).catch(() => {});
        await remove(ref(db, `rooms/${targetId}/voiceStatus`)).catch(() => {});
        await remove(ref(db, `rooms/${targetId}`)).catch((err) => {
            console.error("Gagal menghapus room otomatis:", err);
        });
    }
}

function scheduleAutoLobbyReturn(room, matchSessionKey) {
    if (scheduledFinishSessionKey === matchSessionKey && autoReturnLobbyTimer) return;
    scheduledFinishSessionKey = matchSessionKey;

    if (autoReturnLobbyTimer) {
        clearTimeout(autoReturnLobbyTimer);
        autoReturnLobbyTimer = null;
    }

    const targetRoomId = room?.id || currentRoomId;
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

    const matchSessionKey = `${room.id || currentRoomId || 'room'}_${room.matchStartTime || 'match'}`;
    scheduleAutoLobbyReturn(room, matchSessionKey);

    if (rewardClaimed || claimedMatchId === matchSessionKey) return;
    rewardClaimed = true;
    claimedMatchId = matchSessionKey;

    if (isRelicHunterMode(room.mode)) {
        document.getElementById('reward-coins').textContent = `+0`;
        document.getElementById('reward-points').textContent = `+0`;
        return;
    }

    if (leavePenaltyAppliedForMatch) {
        document.getElementById('reward-coins').textContent = `+0`;
        document.getElementById('reward-points').textContent = `-5`;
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
        let pointDelta = 0;

        if (!hasLeftMatch && me) {
            if (zombieTeamWon) {
                if (wasInitialZombie) {
                    coinDelta = 100;
                    pointDelta = 10;
                } else if (wasInfectedFromHuman) {
                    coinDelta = 0;
                    pointDelta = -5;
                }
            } else if (humanTeamWon) {
                if (isCurrentHumanAlive) {
                    coinDelta = 100;
                    pointDelta = 10;
                } else {
                    coinDelta = 0;
                    pointDelta = -5;
                }
            }
        }

        document.getElementById('reward-coins').textContent = `+${coinDelta}`;
        document.getElementById('reward-points').textContent = pointDelta >= 0 ? `+${pointDelta}` : `${pointDelta}`;

        try {
            const userRef = ref(db, `users/${myKey}`);
            const latestSnap = await get(userRef);
            const latestUser = latestSnap.exists() ? latestSnap.val() : currentUser;

            const nextStats = {
                matches: Number(latestUser.matches || 0) + 1,
                points: Math.max(0, Number(latestUser.points || 0) + pointDelta)
            };

            if (coinDelta > 0) {
                nextStats.coins = Number(latestUser.coins || 0) + coinDelta;
                nextStats.wins = Number(latestUser.wins || 0) + 1;
            }

            await update(userRef, nextStats);
            currentUser = { ...latestUser, ...nextStats };
            updateHeaderUI();
        } catch (err) {
            console.error("Gagal mengupdate reward zombie:", err);
            rewardClaimed = false;
            claimedMatchId = null;
            showToast("Gagal menyimpan hadiah ke server, coba lagi.", true);
        }
        return;
    }

    const isTeamWinner = Boolean(
        room.winnerTeam && myTeam && String(myTeam).toUpperCase() === String(room.winnerTeam).toUpperCase()
    );
    const isWinner = !hasLeftMatch && (
        room.mode === 'Team Deathmatch'
            ? isTeamWinner
            : (
                String(room.winnerUsername || '').toUpperCase() === myUpper ||
                String(room.winner || '').toUpperCase() === myUpper
            )
    );

    const coinDelta = isWinner ? 100 : 0;
    const pointDelta = isWinner ? 10 : -5;

    document.getElementById('reward-coins').textContent = `+${coinDelta}`;
    document.getElementById('reward-points').textContent = pointDelta >= 0 ? `+${pointDelta}` : `${pointDelta}`;

    try {
        const userRef = ref(db, `users/${myKey}`);
        const latestSnap = await get(userRef);
        const latestUser = latestSnap.exists() ? latestSnap.val() : currentUser;

        const nextStats = {
            matches: Number(latestUser.matches || 0) + 1,
            points: Math.max(0, Number(latestUser.points || 0) + pointDelta)
        };

        if (isWinner) {
            nextStats.coins = Number(latestUser.coins || 0) + coinDelta;
            nextStats.wins = Number(latestUser.wins || 0) + 1;
        }

        await update(userRef, nextStats);
        currentUser = { ...latestUser, ...nextStats };
        updateHeaderUI();
    } catch (err) {
      
        console.error("Gagal mengupdate reward:", err);
        rewardClaimed = false;
        claimedMatchId = null;
        showToast("Gagal menyimpan hadiah ke server, coba lagi.", true);
    }
}