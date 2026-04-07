import express from "express";
import axios from "axios";
import dotenv from "dotenv";
import { exec } from "child_process";
import { createHash } from "crypto"; // Импортируем crypto напрямую

dotenv.config();

const app = express();
app.use(express.json());

const BASE = "https://api.music.yandex.net";
const TOKEN = process.env.YM_TOKEN;

app.get("/search", async (req, res) => {
  const query = req.query.q;
  if (!query) return res.status(400).json({ error: "Параметр q обязателен" });

  try {
    const response = await axios.get(`${BASE}/search`, {
      headers: { Authorization: `OAuth ${TOKEN}` },
      params: {
        text: query,
        type: "track",
        limit: 10,
        page: 0,
      },
    });

    const tracks = response.data.result.tracks?.results || [];
    const filteredTracks = tracks.filter(track =>
      track.artists.some(artist =>
        artist.name.toLowerCase().includes("imagine dragons")
      )
    );

    filteredTracks.forEach((track) => {
      const artists = track.artists.map(a => a.name);
      console.log(`🎵 ${track.title} — ${artists.join(", ")}`);
      console.log(`ID трека: ${track.id}`);
    });

 async function playTrack(trackId) {
   try {
     const res = await axios.get(
       `https://api.music.yandex.net/tracks/${trackId}/download-info`,
       { headers: { Authorization: `OAuth ${TOKEN}` } }
     );

     const downloadInfos = res.data.result;
     if (!downloadInfos || !downloadInfos.length) {
       console.log("❌ Нет ссылок на трек");
       return;
     }

     // Логируем структуру ответа
     console.log("📥 Вся структура download-info:", JSON.stringify(downloadInfos, null, 2));

     // 🌐 Ищем объект с downloadInfoUrl (лучшее качество)
     const bestQuality = downloadInfos.find(item => item.bitrateInKbps === 320) ||
                         downloadInfos.find(item => item.bitrateInKbps === 192);

     if (!bestQuality || !bestQuality.downloadInfoUrl) {
       console.log("❌ Не удалось найти ссылку для скачивания");
       return;
     }

     // 🔗 Запрашиваем настоящий URL из downloadInfoUrl
     const linkRes = await axios.get(bestQuality.downloadInfoUrl, {
       responseType: 'text' // Важно: получаем как текст, а не JSON
     });

     // Парсим XML вручную (простой способ — через строки)
     const xml = linkRes.data;

     const hostMatch = xml.match(/<host>(.*?)<\/host>/);
     const pathMatch = xml.match(/<path>(.*?)<\/path>/);
     const tsMatch = xml.match(/<ts>(.*?)<\/ts>/);
     const sMatch = xml.match(/<s>(.*?)<\/s>/);

     if (!hostMatch || !pathMatch || !tsMatch || !sMatch) {
       console.log("❌ Не удалось извлечь данные из XML");
       return;
     }

     const host = hostMatch[1];
     const path = pathMatch[1];
     const ts = tsMatch[1];
     const s = sMatch[1];

     // Секретный ключ для хеширования
     const secret = "XGRlBW9FXlekgbPrRHuSiA";
     const hash = createHash('md5')
       .update(secret + path.slice(1) + s)
       .digest('hex');

     const trackUrl = `https://${host}/get-mp3/${hash}/${ts}${path}`;
     console.log("🎧 Готовый URL трека:", trackUrl);

     // Проигрываем через ffplay
     exec(`ffplay -nodisp -autoexit "${trackUrl}"`);
   } catch (err) {
     console.error("Ошибка при получении трека:", err.message);
     if (err.response) {
       console.error("HTTP Error Response:", err.response.status, err.response.data);
     }
   }
 }

    // Запускаем первый трек из результатов
    if (filteredTracks.length > 0) {
      playTrack(filteredTracks[0].id);
    }

    res.json({
      total: filteredTracks.length,
      results: filteredTracks,
    });
  } catch (err) {
    console.error("API Error:", err.response?.data || err.message);
    res.status(err.response?.status || 500).json({
      error: "API request failed",
      details: err.response?.data,
    });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Сервер запущен на порту ${PORT}`));