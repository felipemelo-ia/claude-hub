// Previsão do tempo (Open-Meteo: gratuito, sem conta e sem chave). É o único acesso à internet do hub
// e pode ser desligado nos ajustes. Só a cidade escolhida é enviada, nada mais.
const https = require('https');

function getJSON(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': 'claude-hub/1.0' }, timeout: 10000 }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

// códigos WMO -> texto + ícone
function describe(code) {
  if (code === 0) return ['Céu limpo', 'sun'];
  if (code <= 2) return ['Poucas nuvens', 'partly'];
  if (code === 3) return ['Nublado', 'cloud'];
  if (code <= 48) return ['Neblina', 'fog'];
  if (code <= 57) return ['Garoa', 'rain'];
  if (code <= 67) return ['Chuva', 'rain'];
  if (code <= 77) return ['Neve', 'snow'];
  if (code <= 82) return ['Pancadas de chuva', 'rain'];
  if (code <= 86) return ['Neve', 'snow'];
  return ['Tempestade', 'storm'];
}

class Weather {
  constructor(getCfg) {
    this.getCfg = getCfg;
    this.data = null;
    this.error = null;
  }

  start() {
    this.refresh();
    this.timer = setInterval(() => this.refresh(), 20 * 60000);
  }

  stop() { clearInterval(this.timer); }

  async setCity(name) {
    const q = encodeURIComponent(String(name).slice(0, 80));
    const r = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${q}&count=1&language=pt&format=json`);
    const hit = r.results && r.results[0];
    if (!hit) throw new Error('Cidade não encontrada');
    return { city: hit.name + (hit.admin1 ? ', ' + hit.admin1 : ''), lat: hit.latitude, lon: hit.longitude };
  }

  async refresh() {
    const w = this.getCfg().weather;
    if (!w.enabled) { this.data = null; return; }
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${w.lat}&longitude=${w.lon}` +
        '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m' +
        '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=4';
      const r = await getJSON(url);
      const c = r.current;
      const [text, icon] = describe(c.weather_code);
      this.data = {
        city: w.city,
        temp: Math.round(c.temperature_2m),
        feels: Math.round(c.apparent_temperature),
        humidity: c.relative_humidity_2m,
        wind: Math.round(c.wind_speed_10m),
        isDay: !!c.is_day,
        text, icon,
        days: r.daily.time.map((d, i) => ({
          day: d,
          max: Math.round(r.daily.temperature_2m_max[i]),
          min: Math.round(r.daily.temperature_2m_min[i]),
          rain: r.daily.precipitation_probability_max[i],
          icon: describe(r.daily.weather_code[i])[1],
        })),
        at: Date.now(),
      };
      this.error = null;
    } catch (e) {
      this.error = String(e.message || e);
    }
  }

  snapshot() {
    return this.data;
  }
}

module.exports = { Weather };
