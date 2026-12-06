let cachedToken = null;
let tokenExpires = 0;

// Погода всегда для деревни Кондратово, Пермский район, Пермский край
const PLACE = { name: "Кондратово", lat: 57.9767, lon: 56.1022 };

const WEATHER_WORDS = /погод|дожд|снег|осадк|зонт|температур|на улице (холодно|тепло)/;

const WMO = {
  0: "ясно", 1: "преимущественно ясно", 2: "переменная облачность", 3: "пасмурно",
  45: "туман", 48: "туман", 51: "морось", 53: "морось", 55: "сильная морось",
  56: "ледяная морось", 57: "ледяная морось", 61: "небольшой дождь", 63: "дождь",
  65: "сильный дождь", 66: "ледяной дождь", 67: "ледяной дождь", 71: "небольшой снег",
  73: "снег", 75: "сильный снег", 77: "снежная крупа", 80: "небольшие ливни",
  81: "ливни", 82: "сильные ливни", 85: "снегопад", 86: "сильный снегопад",
  95: "гроза", 96: "гроза с градом", 99: "гроза с градом"
};

function plural(n, one, few, many) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}

function temp(n) {
  const r = Math.round(n);
  return r < 0 ? `минус ${Math.abs(r)}` : `${r}`;
}

function tempWithUnit(n) {
  const r = Math.round(n);
  return `${temp(r)} ${plural(r, "градус", "градуса", "градусов")}`;
}

function reply(req, text) {
  return {
    version: req.body?.version || "1.0",
    session: req.body?.session,
    response: {
      text,
      end_session: false
    }
  };
}

async function getWeatherAnswer(command) {
  const url =
    "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${PLACE.lat}&longitude=${PLACE.lon}` +
    "&current=temperature_2m,weather_code" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min," +
    "precipitation_probability_max,wind_speed_10m_max" +
    "&wind_speed_unit=ms&timezone=Asia%2FYekaterinburg&forecast_days=3";

  const r = await fetch(url, { signal: AbortSignal.timeout(2500) });
  if (!r.ok) {
    throw new Error("Ошибка погоды: " + r.status);
  }
  const w = await r.json();

  let day = 0;
  let label = "Сегодня";
  if (command.includes("послезавтра")) {
    day = 2;
    label = "Послезавтра";
  } else if (command.includes("завтра")) {
    day = 1;
    label = "Завтра";
  }

  const d = w.daily;
  const desc = WMO[d.weather_code[day]] || "переменная погода";
  const min = d.temperature_2m_min[day];
  const max = d.temperature_2m_max[day];
  const rain = d.precipitation_probability_max[day];
  const wind = Math.round(d.wind_speed_10m_max[day]);

  let text;
  if (day === 0) {
    const nowDesc = WMO[w.current.weather_code] || desc;
    text = `Сейчас в деревне ${PLACE.name} ${tempWithUnit(w.current.temperature_2m)}, ${nowDesc}. `;
  } else {
    text = `${label} в деревне ${PLACE.name} будет ${desc}. `;
  }

  text += `Температура от ${temp(min)} до ${tempWithUnit(max)}. `;

  if (rain !== null && rain !== undefined) {
    const p = Math.round(rain);
    text += `Вероятность осадков ${p} ${plural(p, "процент", "процента", "процентов")}. `;
  }

  text += `Ветер до ${wind} ${plural(wind, "метра", "метров", "метров")} в секунду.`;
  return text;
}

async function getGigaToken() {
  if (cachedToken && Date.now() < tokenExpires) {
    return cachedToken;
  }

  const response = await fetch(
    "https://ngw.devices.sberbank.ru:9443/api/v2/oauth",
    {
      method: "POST",
      signal: AbortSignal.timeout(2500),
      headers: {
        "Authorization": `Basic ${process.env.GIGACHAT_KEY}`,
        "RqUID": crypto.randomUUID(),
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept": "application/json"
      },
      body: "scope=GIGACHAT_API_PERS"
    }
  );

  if (!response.ok) {
    throw new Error("Ошибка авторизации GigaChat: " + response.status);
  }

  const data = await response.json();

  cachedToken = data.access_token;
  tokenExpires = Date.now() + 25 * 60 * 1000;

  return cachedToken;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    // Прогрев: обновляем токен, чтобы первый вопрос отвечался быстро
    await getGigaToken().catch((e) => console.error(e));
    return res.status(200).send("ok");
  }

  try {
    const command =
      req.body?.request?.original_utterance ||
      req.body?.request?.command ||
      "";

    if (!command.trim()) {
      // Заранее получаем токен, чтобы первый вопрос отвечался быстро
      await getGigaToken().catch((e) => console.error(e));
      return res
        .status(200)
        .json(reply(req, "Слушаю тебя. Что хочешь узнать?"));
    }

    // Вопросы про погоду отвечаем сразу, без GigaChat
    const lower = command.toLowerCase();
    if (WEATHER_WORDS.test(lower)) {
      const weatherText = await getWeatherAnswer(lower);
      return res.status(200).json(reply(req, weatherText));
    }

    const token = await getGigaToken();

    const aiResponse = await fetch(
      "https://gigachat.devices.sberbank.ru/api/v1/chat/completions",
      {
        method: "POST",
        signal: AbortSignal.timeout(3500),
        headers: {
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: "GigaChat",
          messages: [
            {
              role: "system",
              content:
                "Ты умный голосовой помощник. " +
                "Отвечай на русском языке, кратко, " +
                "понятно и естественно для устной речи. " +
                "Не используй Markdown и списки без необходимости."
            },
            {
              role: "user",
              content: command
            }
          ],
          stream: false,
          max_tokens: 250
        })
      }
    );

    if (!aiResponse.ok) {
      throw new Error("Ошибка генерации GigaChat: " + aiResponse.status);
    }

    const data = await aiResponse.json();

    const answer =
      data.choices?.[0]?.message?.content ||
      "Не получилось сформировать ответ.";

    return res.status(200).json(reply(req, answer.slice(0, 1000)));
  } catch (error) {
    console.error(error);

    return res
      .status(200)
      .json(reply(req, "Сейчас не получается получить ответ. Попробуй ещё раз."));
  }
}
