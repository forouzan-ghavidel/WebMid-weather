const searchEndpoint = "https://geocoding-api.open-meteo.com/v1/search";
const forecastEndpoint = "https://api.open-meteo.com/v1/forecast";
const currentFields = ["temperature_2m", "apparent_temperature", "relative_humidity_2m", "wind_speed_10m", "weather_code", "is_day"];
const dailyFields = ["weather_code", "temperature_2m_max", "temperature_2m_min", "precipitation_probability_max"];
const storagePrefix = "my-city-weather:";
const cacheLifetime = 30 * 60 * 1000;
const numbers = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0 });

const weatherGroups = [
  { codes: [0], label: "صاف", icon: "sun", nightIcon: "moon" },
  { codes: [1, 2], label: "کمی ابری", icon: "partly", nightIcon: "partly-night" },
  { codes: [3], label: "ابری", icon: "cloud" },
  { codes: [45, 48], label: "مه", icon: "fog" },
  { codes: [51, 53, 55, 56, 57], label: "نم‌نم باران", icon: "drizzle", scene: "rain" },
  { codes: [61, 63, 65, 66, 67], label: "باران", icon: "rain", scene: "rain" },
  { codes: [71, 73, 75, 77], label: "برف", icon: "snow", scene: "snow" },
  { codes: [80, 81, 82], label: "رگبار باران", icon: "showers", scene: "rain" },
  { codes: [85, 86], label: "رگبار برف", icon: "snow-showers", scene: "snow" },
  { codes: [95, 96, 99], label: "رعد و برق", icon: "storm" }
];
const unknownWeather = { label: "نامشخص", icon: "unknown" };

// Fixed artwork paths are selected using resolved city identities.
const genericImage = "./assets/weather/generic/day.webp";
const art = [
  { id: 112931, country: "IR", names: ["تهران", "tehran"], center: [35.69, 51.42],
    day: "./assets/weather/tehran/day.webp", night: "./assets/weather/tehran/night.webp", rain: "./assets/weather/tehran/rain.webp" },
  { id: 113646, country: "IR", names: ["تبریز", "tabriz"], center: [38.08, 46.29],
    day: "./assets/weather/tabriz/day.webp", night: "./assets/weather/tabriz/night.webp" },
  { id: 418863, country: "IR", names: ["اصفهان", "isfahan", "esfahan"], center: [32.65, 51.67],
    day: "./assets/weather/isfahan/day.webp" },
  { id: 115019, country: "IR", names: ["شیراز", "shiraz"], center: [29.61, 52.53],
    day: "./assets/weather/shiraz/day.webp", night: "./assets/weather/shiraz/night.webp" },
  { id: 124665, country: "IR", names: ["مشهد", "mashhad"], center: [36.30, 59.61],
    day: "./assets/weather/mashhad/day.webp", night: "./assets/weather/mashhad/night.webp" },
  { id: 111822, country: "IR", names: ["یزد", "yazd"], center: [31.90, 54.37],
    day: "./assets/weather/yazd/day.webp", night: "./assets/weather/yazd/night.webp" },
  { id: 2988507, country: "FR", names: ["پاریس", "paris"], center: [48.85, 2.35],
    day: "./assets/weather/paris/day.webp" },
  { id: 745044, country: "TR", names: ["استانبول", "istanbul", "i̇stanbul"], center: [41.01, 28.95],
    day: "./assets/weather/istanbul/day.webp" }
];
const countryNames = {
  IR: ["ایران", "iran"],
  FR: ["فرانسه", "france"],
  TR: ["ترکیه", "turkey", "türkiye"]
};

const form = document.querySelector("#city-search");
const queryInput = document.querySelector("#city-query");
const submitButton = document.querySelector("#submit-search");
const statusLine = document.querySelector("#search-status");
const cacheStatus = document.querySelector("#cache-status");
const resultsList = document.querySelector("#city-results");
const recentArea = document.querySelector("#recent");
const recentList = document.querySelector("#recent-cities");
const unitButtons = document.querySelectorAll("[data-unit]");
const weatherPanel = document.querySelector("#weather");
const currentCard = document.querySelector("#current-card");
const sceneImage = document.querySelector("#scene-image");
const daysList = document.querySelector("#forecast-days");
const dayTemplate = document.querySelector("#day-template");

let busy = false;
let displayedCity = null;
let displayedForecast = null;
let unit = readStorage("unit") === "F" ? "F" : "C";
let recents = [];
const savedRecents = readStorage("recents");
if (Array.isArray(savedRecents)) {
  for (const city of savedRecents) {
    if (validCity(city) && !recents.some(function (recent) {
      // Collapse duplicate stored cities using the same identity as live views.
      return sameCity(recent, city);
    })) recents.push(city);
    if (recents.length === 5) break;
  }
}

// Read a namespaced value, including when storage is disabled or corrupt.
function readStorage(key) {
  try {
    return JSON.parse(localStorage.getItem(storagePrefix + key));
  } catch {
    return null;
  }
}

// Let the app run even if a browser refuses to persist the value.
function writeStorage(key, value) {
  try {
    localStorage.setItem(storagePrefix + key, JSON.stringify(value));
  } catch {
    // The current view and preferences remain available in memory.
  }
}

// Accept only places with a name and usable geographic coordinates.
function validCity(city) {
  return typeof city?.name === "string" && city.name.trim() !== "" &&
    Number.isFinite(city.latitude) && Math.abs(city.latitude) <= 90 &&
    Number.isFinite(city.longitude) && Math.abs(city.longitude) <= 180;
}

// Retain the useful geocoding fields and normalize absent text to empty strings.
function cityDetails(result) {
  return {
    id: Number.isInteger(result.id) ? result.id : null,
    name: result.name,
    latitude: result.latitude,
    longitude: result.longitude,
    country: typeof result.country === "string" ? result.country : "",
    country_code: typeof result.country_code === "string" ? result.country_code : "",
    admin1: typeof result.admin1 === "string" ? result.admin1 : "",
    timezone: typeof result.timezone === "string" ? result.timezone : ""
  };
}

// Use exact coordinates for both the cache and coordinate aliases.
function coordinates(city) {
  return city.latitude + "," + city.longitude;
}

// Recognize a revisit by its resolved ID or identical coordinates.
function sameCity(first, second) {
  return (Number.isInteger(first.id) && first.id === second.id) || coordinates(first) === coordinates(second);
}

// Join the available place names without inventing missing metadata.
function cityLabel(city, includeProvince) {
  const values = [city.name];
  if (includeProvince && typeof city.admin1 === "string" && city.admin1 && city.admin1 !== city.name) {
    values.push(city.admin1);
  }
  if (typeof city.country === "string" && city.country) values.push(city.country);
  return values.join("، ");
}

// Catch invalid dates before formatting them in the interface.
function calendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

// Validate the current values and all seven positions in the daily arrays.
function validForecast(data) {
  if (!data?.current || !data.daily) return false;
  for (const field of currentFields) {
    if (!Number.isFinite(data.current[field])) return false;
  }
  const dates = data.daily.time;
  if (!Array.isArray(dates) || dates.length !== 7) return false;
  for (const date of dates) {
    if (!calendarDate(date)) return false;
  }
  for (const field of dailyFields) {
    const values = data.daily[field];
    if (!Array.isArray(values) || values.length !== 7) return false;
    for (const value of values) {
      if (!Number.isFinite(value)) return false;
    }
  }
  return true;
}

// Check HTTP success before reading JSON from either endpoint.
async function requestJson(endpoint, params) {
  const url = endpoint + "?" + new URLSearchParams(params);
  const response = await fetch(url);
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
}

// Announce progress, results, and errors without interrupting keyboard use.
function showStatus(message, kind = "") {
  statusLine.textContent = message;
  statusLine.dataset.kind = kind;
}

// Lock network-entry controls together while a request is pending.
function setBusy(value) {
  busy = value;
  submitButton.disabled = value;
  for (const button of resultsList.querySelectorAll("button")) button.disabled = value;
  for (const button of recentList.querySelectorAll("button")) button.disabled = value;
}

// Remove city choices when a different action supersedes them.
function clearResults() {
  resultsList.replaceChildren();
  resultsList.hidden = true;
}

// Create plain-text native buttons for geocoding choices or recent cities.
function cityButton(city, label) {
  const button = document.createElement("button");
  button.type = "button";
  button.dir = "auto";
  button.textContent = label;
  button.disabled = busy;
  button.addEventListener("click", function () {
    // Both result lists use the saved coordinates directly.
    selectCity(city);
  });
  return button;
}

// Include coordinates only if two readable place labels are identical.
function distinctLabel(city, cities) {
  const label = cityLabel(city, true);
  let matches = 0;
  for (const other of cities) {
    if (cityLabel(other, true) === label) matches += 1;
  }
  return matches > 1 ? label + " (" + coordinates(city) + ")" : label;
}

// Show all valid matches and let the visitor decide among them.
function renderResults(cities) {
  for (const city of cities) {
    const item = document.createElement("li");
    item.append(cityButton(city, distinctLabel(city, cities)));
    resultsList.append(item);
  }
  resultsList.hidden = false;
}

// Keep recent buttons short unless several listed cities share a name.
function recentLabel(city) {
  let matches = 0;
  for (const other of recents) {
    if (normalizedName(city.name) === normalizedName(other.name)) matches += 1;
  }
  return matches === 1 ? city.name : distinctLabel(city, recents);
}

// Rebuild the recent buttons and preserve the focused identity when possible.
function renderRecents() {
  const focusKey = recentList.contains(document.activeElement) ? document.activeElement.dataset.city : null;
  let focusButton = null;
  recentList.replaceChildren();
  for (const city of recents) {
    const button = cityButton(city, recentLabel(city));
    button.dataset.city = coordinates(city);
    if (displayedCity && sameCity(displayedCity, city)) button.setAttribute("aria-current", "true");
    if (button.dataset.city === focusKey) focusButton = button;
    recentList.append(button);
  }
  recentArea.hidden = recents.length === 0;
  if (focusButton && !busy) focusButton.focus();
}

// Keep the five most recently displayed distinct cities.
function rememberCity(city) {
  const next = [city];
  for (const recent of recents) {
    if (!sameCity(recent, city) && next.length < 5) next.push(recent);
  }
  recents = next;
  writeStorage("recents", recents);
}

// Resolve trimmed queries and distinguish missing results from API failures.
async function searchCities(event) {
  event.preventDefault();
  if (busy) return;

  clearResults();
  const query = queryInput.value.trim();
  if (!query) {
    showStatus("نام شهر را وارد کنید.", "error");
    return;
  }

  setBusy(true);
  showStatus("در حال جست‌وجوی شهر…");
  try {
    const data = await requestJson(searchEndpoint, { name: query, count: "5", language: "fa" });
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid geocoding response");
    if (data.results !== undefined && !Array.isArray(data.results)) throw new Error("Invalid city results");

    const cities = [];
    for (const result of (data.results || []).slice(0, 5)) {
      if (validCity(result)) cities.push(cityDetails(result));
    }

    if (cities.length === 0) {
      showStatus("شهری با این نام پیدا نشد", "error");
    } else if (cities.length === 1) {
      await getWeather(cities[0]);
    } else {
      renderResults(cities);
      showStatus("یکی از شهرهای زیر را انتخاب کنید.");
    }
  } catch {
    showStatus("جست‌وجوی شهر انجام نشد. دوباره تلاش کنید.", "error");
  } finally {
    setBusy(false);
    renderRecents();
  }
}

// Reuse the weather path for manual selection and recent-city clicks.
async function selectCity(city) {
  if (busy) return;
  const fromRecent = recentList.contains(document.activeElement);
  const fromResults = resultsList.contains(document.activeElement);
  clearResults();
  setBusy(true);
  try {
    await getWeather(city);
  } finally {
    setBusy(false);
    if (fromRecent) {
      for (const button of recentList.querySelectorAll("button")) {
        if (button.dataset.city === coordinates(city)) button.focus();
      }
    }
    renderRecents();
    if (fromResults && document.activeElement === document.body) queryInput.focus();
  }
}

// Ignore malformed or future-dated cache entries.
function readCache(key) {
  const saved = readStorage(key);
  if (!Number.isFinite(saved?.savedAt) || saved.savedAt <= 0 ||
      saved.savedAt > Date.now() || !validForecast(saved.data)) return null;
  return saved;
}

// Keep cache provenance attached to the weather that is actually displayed.
function describeCache(kind, age) {
  cacheStatus.dataset.kind = kind;
  if (!kind) {
    cacheStatus.textContent = "";
    return;
  }
  const minutes = numbers.format(Math.floor(age / 60000));
  const prefix = kind === "stale" ? "داده‌ی قدیمی، " : "داده از حافظهٔ موقت، ";
  cacheStatus.textContent = prefix + minutes + " دقیقه پیش دریافت شده است.";
}

// Prefer fresh cache data, then the live API, then this city's stale data.
async function getWeather(city) {
  const key = "forecast:" + coordinates(city);
  const saved = readCache(key);
  const age = saved ? Date.now() - saved.savedAt : Infinity;
  if (age < cacheLifetime) {
    displayWeather(city, saved.data);
    describeCache("cached", age);
    showStatus("");
    return;
  }

  showStatus("در حال دریافت وضعیت هوا…");
  let data;
  try {
    data = await requestJson(forecastEndpoint, {
      latitude: city.latitude,
      longitude: city.longitude,
      current: currentFields.join(","),
      daily: dailyFields.join(","),
      timezone: "auto",
      forecast_days: "7"
    });
    if (!validForecast(data)) throw new Error("Incomplete forecast");
  } catch {
    showStatus("دریافت وضعیت هوا ممکن نشد. دوباره تلاش کنید.", "error");
    if (saved) {
      displayWeather(city, saved.data);
      describeCache("stale", Date.now() - saved.savedAt);
    }
    return;
  }

  writeStorage(key, { savedAt: Date.now(), data });
  displayWeather(city, data);
  describeCache("");
  showStatus("");
}

// Resolve the shared WMO label and icon for current and daily weather.
function weatherInfo(code) {
  for (const group of weatherGroups) {
    if (group.codes.includes(code)) return group;
  }
  return unknownWeather;
}

// Normalize common place-name variations used in artwork matching.
function normalizedName(name) {
  return typeof name === "string" ? name.trim().replace(/\s+/g, " ").toLowerCase()
    .replace(/[يى]/g, "ی").replace(/ك/g, "ک") : "";
}

// Select known artwork only for a matching city identity and region.
function cityArt(city) {
  for (const scene of art) {
    const code = normalizedName(city.country_code).toUpperCase();
    const countryMatches = code ? code === scene.country :
      countryNames[scene.country].includes(normalizedName(city.country));
    const nearby = Math.abs(city.latitude - scene.center[0]) < .4 &&
      Math.abs(city.longitude - scene.center[1]) < .4;
    if (nearby && (city.id === scene.id && (!code || countryMatches) ||
        countryMatches && scene.names.includes(normalizedName(city.name)))) return scene;
  }
  return { day: genericImage };
}

// Apply one fixed scene and the CSS treatment for local conditions.
function renderScene(city, current, info) {
  const images = cityArt(city);
  const isNight = current.is_day === 0;
  const knownDay = current.is_day === 1;
  let image = images.day;
  if (isNight && images.night) image = images.night;
  if (knownDay && info.scene === "rain" && images.rain) image = images.rain;

  currentCard.classList.toggle("night", isNight);
  currentCard.classList.toggle("unknown-light", !isNight && !knownDay);
  currentCard.classList.toggle("snow-weather", info.scene === "snow");
  sceneImage.classList.toggle("night-filter", isNight && !images.night);
  sceneImage.hidden = false;
  if (sceneImage.getAttribute("src") !== image) sceneImage.src = image;
}

// Fall back once to the generic panorama, then let the card background show.
function recoverScene() {
  if (sceneImage.getAttribute("src") === genericImage) {
    sceneImage.hidden = true;
    sceneImage.removeAttribute("src");
    return;
  }
  sceneImage.classList.toggle("night-filter", currentCard.classList.contains("night"));
  sceneImage.src = genericImage;
}

// Format temperatures from the original Celsius values on each render.
function temperature(celsius) {
  const value = Math.round(unit === "F" ? celsius * 9 / 5 + 32 : celsius);
  return numbers.format(value || 0) + "°" + unit;
}

// Render the current and apparent temperatures in the chosen unit.
function renderTemperatures() {
  const current = displayedForecast.current;
  document.querySelector("#reading-value").textContent = temperature(current.temperature_2m).slice(0, -2);
  document.querySelector(".reading-unit").textContent = "°" + unit;
  document.querySelector("#apparent").textContent = temperature(current.apparent_temperature);
}

// Render exactly seven daily readings using the API's calendar dates.
function renderForecast(daily) {
  const cards = document.createDocumentFragment();
  for (let i = 0; i < daily.time.length; i += 1) {
    const card = dayTemplate.content.cloneNode(true);
    const date = calendarDate(daily.time[i]);
    const day = i === 0 ? "امروز" : date.toLocaleDateString("fa-IR", { weekday: "long", timeZone: "UTC" });
    const info = weatherInfo(daily.weather_code[i]);
    const high = temperature(daily.temperature_2m_max[i]);
    const low = temperature(daily.temperature_2m_min[i]);
    card.querySelector("h3").textContent = day;
    card.querySelector(".day-icon").setAttribute("aria-label", info.label);
    card.querySelector("use").setAttribute("href", "#" + info.icon);
    const rain = numbers.format(daily.precipitation_probability_max[i]) + "%";
    card.querySelector(".rain-chance bdi").textContent = rain;
    card.querySelector(".high").textContent = high;
    card.querySelector(".low").textContent = low;
    cards.append(card);
  }
  daysList.replaceChildren(cards);
}

// Update the place, illustration, readings, and forecast from one valid response.
function displayWeather(city, data) {
  displayedCity = city;
  displayedForecast = data;
  const current = data.current;
  const info = weatherInfo(current.weather_code);
  const localDate = typeof current.time === "string" ? current.time.split("T")[0] : "";
  const day = calendarDate(localDate) ? localDate : data.daily.time[0];
  const date = document.querySelector("#current-date");

  document.querySelector("#location").textContent = cityLabel(city, false);
  date.dateTime = day;
  date.textContent = calendarDate(day).toLocaleDateString("fa-IR", {
    weekday: "long", day: "numeric", month: "long", timeZone: "UTC"
  });
  document.querySelector("#current-icon").setAttribute("href", "#" + (current.is_day === 0 && info.nightIcon || info.icon));
  document.querySelector("#condition").textContent = info.label;
  const humidityUnit = data.current_units?.relative_humidity_2m === "%" ? data.current_units.relative_humidity_2m : "%";
  const windUnit = data.current_units?.wind_speed_10m === "km/h" ? data.current_units.wind_speed_10m : "km/h";
  document.querySelector("#humidity").textContent = numbers.format(current.relative_humidity_2m) + humidityUnit;
  document.querySelector("#wind-speed").textContent = numbers.format(current.wind_speed_10m) + " " + windUnit;
  renderScene(city, current, info);
  renderTemperatures();
  renderForecast(data.daily);
  weatherPanel.hidden = false;
  rememberCity(city);
}

// Keep the active unit exposed to both sighted and screen reader users.
function updateUnitButtons() {
  for (const button of unitButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.unit === unit));
  }
}

// Change the displayed temperatures without fetching weather or replacing the scene.
function changeUnit(event) {
  const next = event.currentTarget.dataset.unit;
  if (next === unit) return;
  unit = next;
  writeStorage("unit", unit);
  updateUnitButtons();
  if (displayedForecast) {
    renderTemperatures();
    renderForecast(displayedForecast.daily);
  }
}

form.addEventListener("submit", searchCities);
sceneImage.addEventListener("error", recoverScene);
for (const button of unitButtons) button.addEventListener("click", changeUnit);
updateUnitButtons();
renderRecents();
