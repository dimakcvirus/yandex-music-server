#!/usr/bin/env node
import dotenv from "dotenv";
import { createHash } from "crypto";
import { createRequire } from "module";
import axios from "axios";
import prompts from "prompts";

dotenv.config();

// --- node-mpv ---
const require = createRequire(import.meta.url);
const MPV = require("node-mpv");

const mpv = new MPV({ audio_only: true, loop: false });
let currentTrackInfo = null;

// --- Настройки API ---
const BASE = "https://api.music.yandex.net";
const TOKEN = process.env.YM_TOKEN;

// --- Вспомогательные функции ---
function formatTime(seconds) {
  if (!seconds || isNaN(seconds)) return "00:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

async function ensureMPVStarted() {
  try {
    await mpv.start();
  } catch (err) {
    console.error("❌ Ошибка запуска MPV:", err.message);
  }
}

// --- Воспроизведение трека по ID ---
async function playTrack(track) {
  currentTrackInfo = {
    id: track.id,
    title: track.title,
    artists: track.artists.map(a => a.name),
  };

  console.log(`📌 Сейчас играет: ${currentTrackInfo.title} — ${currentTrackInfo.artists.join(", ")}`);

  // Получаем ссылку на mp3
  const downloadRes = await axios.get(
    `https://api.music.yandex.net/tracks/${track.id}/download-info`,
    { headers: { Authorization: `OAuth ${TOKEN}` } }
  );

  const downloadInfos = downloadRes.data.result;
  if (!downloadInfos || !downloadInfos.length) return;

  const bestQuality =
    downloadInfos.find(i => i.bitrateInKbps === 320) ||
    downloadInfos.find(i => i.bitrateInKbps === 192);

  const xml = (await axios.get(bestQuality.downloadInfoUrl, { responseType: "text" })).data;

  const host = xml.match(/<host>(.*?)<\/host>/)[1];
  const path = xml.match(/<path>(.*?)<\/path>/)[1];
  const ts = xml.match(/<ts>(.*?)<\/ts>/)[1];
  const s = xml.match(/<s>(.*?)<\/s>/)[1];
  const secret = "XGRlBW9FXlekgbPrRHuSiA";
  const hash = createHash("md5").update(secret + path.slice(1) + s).digest("hex");

  const trackUrl = `https://${host}/get-mp3/${hash}/${ts}${path}`;

  await ensureMPVStarted();
  try { await mpv.stop(); } catch {}
  await mpv.load(trackUrl);
}

// --- Поиск треков ---
async function searchTracks(query) {
  const res = await axios.get(`${BASE}/search`, {
    headers: { Authorization: `OAuth ${TOKEN}` },
    params: { text: query, type: "track", limit: 10, page: 0 },
  });

  const tracks = res.data.result.tracks?.results || [];
  return tracks;
}

// --- Главное меню ---
async function mainMenu() {
  while (true) {
    const action = await prompts({
      type: 'select',
      name: 'value',
      message: 'Выберите действие:',
      choices: [
        { title: '🔍 Поиск трека', value: 'search' },
        { title: '⏸️ Пауза', value: 'pause' },
        { title: '▶️ Воспроизведение', value: 'resume' },
        { title: '🛑 Стоп', value: 'stop' },
        { title: '⏱️ Текущее время трека', value: 'time' },
        { title: '❌ Выход', value: 'exit' },
      ],
    });

    switch (action.value) {
      case 'search':
        const query = (await prompts({ type: 'text', name: 'value', message: 'Введите поисковый запрос:' })).value;
        const tracks = await searchTracks(query);
        if (tracks.length === 0) {
          console.log("❌ Треки не найдены");
          break;
        }
        const trackChoice = await prompts({
          type: 'select',
          name: 'value',
          message: 'Выберите трек для воспроизведения:',
          choices: tracks.map(t => ({
            title: `${t.title} — ${t.artists.map(a => a.name).join(', ')}`,
            value: t,
          })),
        });
        await playTrack(trackChoice.value);
        break;

      case 'pause':
        await mpv.pause();
        console.log("⏸️ Пауза");
        break;

      case 'resume':
        await mpv.resume();
        console.log("▶️ Воспроизведение");
        break;

      case 'stop':
        await mpv.stop();
        console.log("🛑 Стоп");
        currentTrackInfo = null;
        break;

      case 'time':
        const pos = await mpv.getProperty('time-pos');
        const dur = await mpv.getProperty('duration');
        console.log(`⏱️ ${formatTime(pos)} / ${formatTime(dur)}`);
        break;

      case 'exit':
        process.exit(0);
    }
  }
}

// --- Запуск ---
console.log("🎧 Yandex Music CLI запущен");
mainMenu();