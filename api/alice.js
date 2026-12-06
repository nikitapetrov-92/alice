let cachedToken = null;
let tokenExpires = 0;

async function getGigaToken() {
  if (cachedToken && Date.now() < tokenExpires) {
    return cachedToken;
  }

  const response = await fetch(
    "https://api.giga.chat/api/v2/oauth",
    {
      method: "POST",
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
    throw new Error("Ошибка авторизации GigaChat");
  }

  const data = await response.json();

  cachedToken = data.access_token;
  tokenExpires = Date.now() + 25 * 60 * 1000;

  return cachedToken;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const command =
      req.body?.request?.original_utterance ||
      req.body?.request?.command ||
      "";

    if (!command.trim()) {
      return res.status(200).json({
        version: "1.0",
        response: {
          text: "Слушаю тебя. Что хочешь узнать?",
          end_session: false
        }
      });
    }

    const token = await getGigaToken();

    const aiResponse = await fetch(
      "https://api.giga.chat/v1/chat/completions",
      {
        method: "POST",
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
      throw new Error("Ошибка генерации GigaChat");
    }

    const data = await aiResponse.json();

    const answer =
      data.choices?.[0]?.message?.content ||
      "Не получилось сформировать ответ.";

    const text = answer.slice(0, 1000);

    return res.status(200).json({
      version: "1.0",
      response: {
        text,
        end_session: false
      }
    });

  } catch (error) {
    console.error(error);

    return res.status(200).json({
      version: "1.0",
      response: {
        text: "Сейчас не получается получить ответ. Попробуй ещё раз.",
        end_session: false
      }
    });
  }
}


