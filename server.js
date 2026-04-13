#!/usr/bin/env node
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
});

let isMPVStarted = false;
let progressInterval = null;
let currentResults = [];
let currentTrackInfo = null;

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
  } catch (e) {}
}

// --- play track ---
async function playTrack(track) {
  if (!track) return;

  currentTrackInfo = track;

  if (progressInterval) clearInterval(progressInterval);

  progressInterval = setInterval(updateProgress, 500);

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

    log.add(`▶️ ${track.title}`);
    screen.render();
  } catch (e) {
    log.add(`❌ play error: ${e.message}`);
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
  height: "100%",
  border: "line",
  label: "Player",
});

// controls
const control = blessed.listbar({
  parent: controlWrapper,
  top: 0,
  width: "100%",
  height: 3,
  commands: {
    Поиск: {
      callback: () => {
        input.show();
        input.focus();
      },
    },
    Пауза: {
      callback: async () => {
        await mpv.pause();
        log.add("⏸️ pause");
        screen.render();
      },
    },
    Старт: {
      callback: async () => {
        await mpv.resume();
        log.add("▶️ resume");
        screen.render();
      },
    },
    Стоп: {
      callback: async () => {
        await mpv.stop();

        if (progressInterval) {
          clearInterval(progressInterval);
          progressInterval = null;
        }

        log.add("🛑 stop");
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
  top: 3,
  left: "50%",
  width: "50%",
  height: "50%",
  border: "line",
  label: "Logs",
});

// input
const input = blessed.textbox({
  parent: screen,
  top: 20,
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
});

// progress
const progress = blessed.progressbar({
  parent: controlWrapper,
  bottom: 3,
  height: 3,
  width: "100%",
  border: "line",
  label: "Progress",
  filled: 0,
});

// time
const timeBox = blessed.box({
  parent: controlWrapper,
  bottom: 0,
  height: 3,
  width: "100%",
  border: "line",
  label: "Time",
  content: "00:00 / 00:00",
});

// --- progress update ---
async function updateProgress() {
  try {
    const pos = await mpv.getProperty("time-pos");
    const dur = await mpv.getProperty("duration");

    if (!dur) return;

    progress.setProgress((pos / dur) * 100);
    timeBox.setContent(`${formatTime(pos)} / ${formatTime(dur)}`);

    screen.render();
  } catch {}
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