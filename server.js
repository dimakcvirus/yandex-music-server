import express from "express";
import axios from "axios";
import dotenv from "dotenv";
import { createHash } from "crypto";
import { createRequire } from "module";

dotenv.config();
const app = express();
app.use(express.json());

const BASE = "https://api.music.yandex.net";
const TOKEN = process.env.YM_TOKEN;

// Импорт node-mpv
const require = createRequire(import.meta.url);
const MPV = require("node-mpv");

// Настройки MPV
const mpv = new MPV({
  audio_only: true,
  loop: false,
  // Можно указать путь к mpv, если он не в PATH
  // executable: "/usr/local/bin/mpv"
});

let currentTrackInfo = null;

// --- Вспомогательная функция форматирования времени ---
function formatTime(seconds) {
  if (!seconds || isNaN(seconds)) return "00:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

// --- Старт MPV (если не запущен) ---
async function ensureMPVStarted() {
  try {
    await mpv.start(); // mpv.start() автоматически запускает процесс
  } catch (err) {
    console.error("❌ Ошибка запуска MPV:", err.message);
  }
}

// --- Маршруты управления ---
app.get("/stop", async (req, res) => {
  try {
    if (currentTrackInfo) {
      const info = { ...currentTrackInfo };
      await mpv.stop();
      currentTrackInfo = null;
      res.json({ message: "Трек остановлен", stoppedTrack: info });
    } else {
      res.json({ message: "Нет активного трека" });
    }
  } catch (err) {
    res.status(500).json({ error: "Не удалось остановить трек" });
  }
});

app.get("/pause", async (req, res) => {
  try {
    await mpv.pause();
    res.json({ message: "Трек на паузе" });
  } catch (err) {
    res.status(500).json({ error: "Не удалось поставить на паузу" });
  }
});

app.get("/resume", async (req, res) => {
  try {
    await mpv.resume();
    res.json({ message: "Воспроизведение возобновлено" });
  } catch (err) {
    res.status(500).json({ error: "Не удалось возобновить воспроизведение" });
  }
});

app.get("/time", async (req, res) => {
  try {
    const timePos = await mpv.getProperty("time-pos");
    const duration = await mpv.getProperty("duration");
    const percent = await mpv.getProperty("percent-pos");

    res.json({
      currentTime: timePos,
      duration,
      percent: Math.round(percent),
      formatted: {
        current: formatTime(timePos),
        total: formatTime(duration),
      },
    });
  } catch (err) {
    res.status(500).json({ error: "Не удалось получить время трека" });
  }
});

// --- Поиск трека и воспроизведение ---
app.get("/search", async (req, res) => {
  const query = req.query.q;
  if (!query) return res.status(400).json({ error: "Параметр q обязателен" });

  try {
    const response = await axios.get(`${BASE}/search`, {
      headers: { Authorization: `OAuth ${TOKEN}` },
      params: { text: query, type: "track", limit: 10, page: 0 },
    });

    const tracks = response.data.result.tracks?.results || [];

    // Пример фильтра по исполнителю Imagine Dragons
    const filteredTracks = tracks.filter((track) =>
      track.artists.some((artist) =>
        artist.name.toLowerCase().includes("imagine dragons")
      )
    );

    filteredTracks.forEach((track) => {
      const artists = track.artists.map((a) => a.name);
      console.log(`🎵 ${track.title} — ${artists.join(", ")}`);
      console.log(`ID трека: ${track.id}`);
    });

    async function playTrack(trackId) {
      const track = filteredTracks.find((t) => t.id === trackId);
      if (!track) return;

      currentTrackInfo = {
        id: track.id,
        title: track.title,
        artists: track.artists.map((a) => a.name),
      };

      console.log("📌 Текущий трек:", currentTrackInfo.title);

      // Получаем ссылку на mp3
      const downloadRes = await axios.get(
        `https://api.music.yandex.net/tracks/${trackId}/download-info`,
        { headers: { Authorization: `OAuth ${TOKEN}` } }
      );

      const downloadInfos = downloadRes.data.result;
      if (!downloadInfos || !downloadInfos.length) return;

      const bestQuality =
        downloadInfos.find((item) => item.bitrateInKbps === 320) ||
        downloadInfos.find((item) => item.bitrateInKbps === 192);

      const linkRes = await axios.get(bestQuality.downloadInfoUrl, { responseType: "text" });
      const xml = linkRes.data;

      const host = xml.match(/<host>(.*?)<\/host>/)[1];
      const path = xml.match(/<path>(.*?)<\/path>/)[1];
      const ts = xml.match(/<ts>(.*?)<\/ts>/)[1];
      const s = xml.match(/<s>(.*?)<\/s>/)[1];
      const secret = "XGRlBW9FXlekgbPrRHuSiA";
      const hash = createHash("md5").update(secret + path.slice(1) + s).digest("hex");

      const trackUrl = `https://${host}/get-mp3/${hash}/${ts}${path}`;
      console.log("🎧 Ссылка на трек:", trackUrl);

      await ensureMPVStarted();
      try { await mpv.stop(); } catch {}
      await mpv.load(trackUrl);
      console.log(`▶️ Играет: ${track.title} — ${currentTrackInfo.artists.join(", ")}`);
    }

    if (filteredTracks.length > 0) {
      playTrack(filteredTracks[0].id);
    }

    res.json({ total: filteredTracks.length, results: filteredTracks });
  } catch (err) {
    console.error("API Error:", err.response?.data || err.message);
    res.status(err.response?.status || 500).json({
      error: "API request failed",
      details: err.response?.data,
    });
  }
});

// --- Запуск сервера ---
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Сервер запущен на порту ${PORT}`));