let cachedToken = null;
let tokenExpires = 0;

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
