#!/usr/bin/env node
import fs from "fs";
import blessed from "blessed";
import dotenv from "dotenv";
import { createHash } from "crypto";
import { createRequire } from "module";
import axios from "axios";
import prompts from "prompts";

dotenv.config();

// --- mpv ---
const require = createRequire(import.meta.url);
const MPV = require("node-mpv");

const mpv = new MPV({
  audio_only: true,
  loop: false,
  auto_restart: true,
});

let isMPVStarted = false;
let progressInterval = null;
let currentResults = [];
let currentTrackInfo = null;
let waveSessionId = null;

// --- API ---
const BASE = "https://api.music.yandex.net";
const TOKEN = process.env.YM_TOKEN;

// --- utils ---
function formatTime(seconds) {
  if (!seconds || isNaN(seconds)) return "00:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// --- mpv start ---
async function ensureMPVStarted() {
  if (isMPVStarted) return;

  try {
    await mpv.start();
    isMPVStarted = true;
  } catch (e) { }
}

function logToFile(message) {
  const time = new Date().toISOString();
  const line = `[${time}] ${message}\n`;

  fs.appendFile("feedback.log", line, (err) => {
    if (err) {
      console.error("File log error:", err);
    }
  });
}


let waveTimer = null;

function startVisualizer() {
  const width = 20; // ширина визуализатора в символах
  let phase = 0;

  if (waveTimer) clearInterval(waveTimer);

  waveTimer = setInterval(() => {
    const bars = [];
    for (let i = 0; i < width; i++) {
      // Синусоидальные волны с разными частотами — имитируют бас, средние, высокие
      const low = Math.sin(phase + i * 0.3) * 0.5;
      const mid = Math.sin(phase * 1.5 + i * 0.5) * 0.3;
      const high = Math.sin(phase * 2.0 + i * 1.1) * 0.2;

      const sum = low + mid + high;
      const height = Math.floor((sum + 1) * 3); // от 0 до 6 уровней

      // Выбираем символ в зависимости от высоты
      bars.push(
        height === 0 ? " " :
        height === 1 ? "▁" :
        height === 2 ? "▂" :
        height === 3 ? "▃" :
        height === 4 ? "▄" :
        height === 5 ? "▅" :
        height === 6 ? "▆" : "▇"
      );
    }

    visualizer.setContent(bars.join(" "));
    phase += 0.15; // скорость движения волны

    screen.render();
  }, 120);
}

function stopVisualizer() {
  if (waveTimer) clearInterval(waveTimer);
  visualizer.setContent("");
  screen.render();
}



// --- play track ---
async function playTrack(track) {
  if (!track) return;

  currentTrackInfo = track;



  try {
    const downloadRes = await axios.get(
      `https://api.music.yandex.net/tracks/${track.id}/download-info`,
      { headers: { Authorization: `OAuth ${TOKEN}` } }
    );

    const infos = downloadRes.data.result;
    if (!infos?.length) return;

    const best =
      infos.find(i => i.bitrateInKbps === 320) ||
      infos.find(i => i.bitrateInKbps === 192);

    const xml = (
      await axios.get(best.downloadInfoUrl, { responseType: "text" })
    ).data;

    const host = xml.match(/<host>(.*?)<\/host>/)[1];
    const path = xml.match(/<path>(.*?)<\/path>/)[1];
    const ts = xml.match(/<ts>(.*?)<\/ts>/)[1];
    const s = xml.match(/<s>(.*?)<\/s>/)[1];

    const secret = "XGRlBW9FXlekgbPrRHuSiA";
    const hash = createHash("md5")
      .update(secret + path.slice(1) + s)
      .digest("hex");

    const url = `https://${host}/get-mp3/${hash}/${ts}${path}`;

    await ensureMPVStarted();
    await mpv.stop();
    await mpv.load(url);
    progress.setProgress(0);
    timeBox.setContent("00:00 / 00:00");
    screen.render();

    // 🔥 ждём пока mpv реально загрузит трек
    await waitForDuration();

    // 🔥 перезапускаем прогресс
    if (progressInterval) clearInterval(progressInterval);

    progressInterval = setInterval(updateProgress, 500);

const artistNames = track.artists.map(a => a.name).join(", ");
log.add(`▶️ ${artistNames} — ${track.title}`);

   
    startVisualizer();
    screen.render();
  } catch (e) {
    managementHistory.add(`❌ play error: ${e.message}`);
  }
}



async function sendWaveFeedback(type, trackId = null) {
  const body = {
    type,
    timestamp: new Date().toISOString(), // ✅ ВАЖНО
  };

  if (trackId) body.trackId = String(trackId);

  if (type === "trackFinished") {
    const pos = await mpv.getProperty("time-pos").catch(() => 180);
    body.totalPlayedSeconds = Math.floor(pos || 180);
  }

  try {
    await axios.post(
      `${BASE}/rotor/station/user:onyourwave/feedback`,
      body,
      {
        headers: { Authorization: `OAuth ${TOKEN}` }
      }
    );
  } catch (e) {
    const errorData = e.response?.data || e.message;
    const errorText = JSON.stringify(errorData, null, 2);

    managementHistory.add("❌ feedback error");
    managementHistory.add(errorText);

    logToFile("FEEDBACK ERROR:");
    logToFile(errorText);
    logToFile("----------------------");
  }
}
// --- search ---
async function searchTracks(query) {
  const res = await axios.get(`${BASE}/search`, {
    headers: { Authorization: `OAuth ${TOKEN}` },
    params: { text: query, type: "track", limit: 10, page: 0 },
  });

  return res.data.result.tracks?.results || [];
}
async function startMyWave() {
  managementHistory.add("🎧 wave started");

  await sendWaveFeedback("radioStarted");

  loadNextWaveTrack();
}
async function loadNextWaveTrack() {
  try {
    const res = await axios.get(
      `${BASE}/rotor/station/user:onyourwave/tracks`,
      {
        headers: { Authorization: `OAuth ${TOKEN}` }
      }
    );

    const track = res.data?.result?.sequence?.[0]?.track;

    if (!track) {
      managementHistory.add("❌ wave: empty");
      return;
    }

    await playTrack(track);

    // 👉 важно: сообщаем что трек проигран
    setTimeout(async () => {
      await sendWaveFeedback("trackFinished", track.id);
      loadNextWaveTrack();
    }, (track.duration || 180) * 1000);

  } catch (e) {
    managementHistory.add("❌ wave error: " + e.message);
  }
}

// --- UI ---
const screen = blessed.screen({
  smartCSR: true,
  title: "Yandex Music Player",
});

// wrapper
const controlWrapper = blessed.box({
  parent: screen,
  top: 0,
  left: 0,
  width: "50%",
  height: "50%",
  border: "line",
  label: "Player",
});

// controls
const control = blessed.listbar({
  parent: controlWrapper,
  top: 0,
  width: "95%",
  height: "20%",
  left: "center",
  commands: {
    "Моя волна": {
      callback: () => startMyWave()

    },
    "Поиск": {
      callback: () => {
        input.show();
        input.focus();
      },
    },
    "Пауза": {
      callback: async () => {
        await mpv.pause();
        managementHistory.add("⏸️ pause");
        screen.render();
      },
    },
    "Старт": {
      callback: async () => {
        await mpv.resume();
        managementHistory.add("▶️ resume");
        screen.render();
      },
    },
    "Стоп": {
      callback: async () => {
        await mpv.stop();

        if (progressInterval) {
          clearInterval(progressInterval);
          progressInterval = null;
        }
        stopVisualizer();
        managementHistory.add("🛑 stop");
        screen.render();
      },
    },
  },
  keys: true,
  mouse: true,
  border: "line",
  style: { selected: { bg: "blue" } },
});

// log
const log = blessed.log({
  parent: screen,
  top: 0,
  left: "50%",
  width: "50%",
  height: "25%",
  border: "line",
  label: "История треков",
});
const managementHistory = blessed.log({
  parent: screen,
  top: 10,
  left: "50%",
  width: "50%",
  height: "25%",
  border: "line",
  label: "История команд",
})

// input
const input = blessed.textbox({
  parent: screen,
  label: "Поиск трека",
  top: 18,
  left: "50%",
  width: "50%",
  height: 3,
  hidden: true,
  inputOnFocus: true,
  border: "line",
});

// list
const searchTrack = blessed.list({
  parent: screen,
  top: 23,
  left: "50%",
  width: "50%",
  height: "50%",
  keys: true,
  mouse: true,
  border: "line",
  hidden: true,
  style: { selected: { bg: "blue" } },
});

const wrapperTimeProgress = blessed.box({
  parent: controlWrapper,
  top: 4,
  left: "center",
  width: "95%",
  height: 6,
  border: "line",
});


// time
const timeBox = blessed.box({
  parent: wrapperTimeProgress,
  top: 0,
  height: 3,
  width: "100%-2",
  left: "center",
  content: "00:00 / 00:00",
});
// progress
const progress = blessed.progressbar({
  parent: wrapperTimeProgress,
  top: 3,
  height: 1,
  width: "100%-2",
  left: "center",
  style: {
    bar: { bg: "white" },
  },
});
const visualizer = blessed.box({
  parent: controlWrapper,
  top: 12,           // чуть ниже прогресса
  left: "center",
  width: "90%",      // ✅ Шире — почти вся ширина
  height: '20%',         // ✅ Фиксированная высота — больше места для анимации
  content: "",       // ✅ Используй content, а не label
  align: "center",   // центрируем текст
  style: {
    border: { fg: "green" },
    fg: "green"
  }
});
// --- progress update ---
async function updateProgress() {
  try {
    const pos = await mpv.getProperty("time-pos");
    const dur = await mpv.getProperty("duration");

    if (!dur || pos == null) return;

    const safePos = Math.min(pos, dur);
    const percent = (safePos / dur) * 100;

    progress.setProgress(Math.floor(percent));

    timeBox.setContent(
      `${formatTime(safePos)} / ${formatTime(dur)}`
    );

    screen.render();
  } catch { }
}

async function waitForDuration() {
  for (let i = 0; i < 15; i++) {
    try {
      const dur = await mpv.getProperty("duration");
      if (dur && dur > 0) return true;
    } catch { }
    await new Promise(r => setTimeout(r, 200));
  }
  return false;
}

// --- search submit ---
input.on("submit", async (value) => {
  input.setValue("");
  input.hide();

  const tracks = await searchTracks(value);
  currentResults = tracks;

  const items = tracks.map(
    t => `${t.title} — ${t.artists.map(a => a.name).join(", ")}`
  );

  searchTrack.setItems(items.length ? items : ["❌ empty"]);

  searchTrack.show();
  searchTrack.focus();
  searchTrack.select(0);

  screen.render();
});

// --- select track ---
searchTrack.on("select", async (_, index) => {
  const track = currentResults[index];
  if (!track) return;

  await playTrack(track);

  searchTrack.hide();
  control.focus();
});

// escape
screen.key(["escape"], () => {
  input.hide();
  searchTrack.hide();
  control.focus();
  screen.render();
});

// exit
screen.key(["q", "C-c"], () => process.exit(0));

control.focus();
screen.render();
