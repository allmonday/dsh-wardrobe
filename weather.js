/**
 * Weather lookup for outfit planning, from the free Open-Meteo API (no key).
 * The family lives in Shanghai; the coordinates are constants on purpose —
 * simple beats configurable until the need shows up.
 */

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const SHANGHAI = { latitude: 31.2304, longitude: 121.4737, label: '上海' };
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** WMO weather interpretation code → short Chinese description. */
const WEATHER_TEXT = {
  0: '晴', 1: '大部晴朗', 2: '局部多云', 3: '阴',
  45: '雾', 48: '雾凇',
  51: '毛毛雨', 53: '毛毛雨', 55: '浓毛毛雨',
  56: '冻毛毛雨', 57: '浓冻毛毛雨',
  61: '小雨', 63: '中雨', 65: '大雨',
  66: '冻雨', 67: '强冻雨',
  71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
  80: '小阵雨', 81: '阵雨', 82: '强阵雨',
  85: '小阵雪', 86: '大阵雪',
  95: '雷阵雨', 96: '雷阵雨伴冰雹', 99: '雷阵雨伴大冰雹',
};

/**
 * Fetch the daily forecast.
 * @param {number} [days] - 1..7 forecast days, default 7.
 * @returns {Promise<{ label: string, days: Array<object> }>}
 */
export async function fetchForecast(days = 7) {
  const count = Math.min(Math.max(Math.trunc(days) || 7, 1), 7);
  const url = new URL(FORECAST_URL);
  url.searchParams.set('latitude', String(SHANGHAI.latitude));
  url.searchParams.set('longitude', String(SHANGHAI.longitude));
  url.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code');
  url.searchParams.set('timezone', 'Asia/Shanghai');
  url.searchParams.set('forecast_days', String(count));

  let response;
  try {
    response = await fetch(url, { headers: { accept: 'application/json' } });
  } catch (error) {
    throw new Error(`天气服务不可达：${error?.message ?? error}`);
  }
  if (!response.ok) throw new Error(`天气服务返回 ${response.status}`);

  const body = await response.json();
  const daily = body?.daily;
  if (!daily || !Array.isArray(daily.time)) throw new Error('天气服务返回了无法解析的数据');

  const out = daily.time.map((date, index) => ({
    date,
    weekday: WEEKDAYS[new Date(`${date}T12:00:00+08:00`).getDay()],
    min: daily.temperature_2m_min?.[index],
    max: daily.temperature_2m_max?.[index],
    precipitation: daily.precipitation_probability_max?.[index],
    code: daily.weather_code?.[index],
    text: WEATHER_TEXT[daily.weather_code?.[index]] ?? '—',
  }));
  return { label: SHANGHAI.label, days: out };
}

/** Render the forecast as compact Chinese lines for the model and the user. */
export function formatForecast(forecast) {
  const lines = forecast.days.map((day) => {
    const temp = `${Math.round(day.min)}~${Math.round(day.max)}°C`;
    const rain = day.precipitation == null ? '' : ` 降水${day.precipitation}%`;
    return `${day.date} ${day.weekday} ${temp} ${day.text}${rain}`;
  });
  return `${forecast.label} ${forecast.days.length} 天预报：\n${lines.join('\n')}`;
}
