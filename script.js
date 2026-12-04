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

// Match resolved cities to the illustration names used by CSS.
const art = [
  { key: "tehran", id: 112931, country: "IR", names: ["تهران", "tehran"], center: [35.69, 51.42] },
  { key: "tabriz", id: 113646, country: "IR", names: ["تبریز", "tabriz"], center: [38.08, 46.29] },
  { key: "isfahan", id: 418863, country: "IR", names: ["اصفهان", "isfahan", "esfahan"], center: [32.65, 51.67] },
  { key: "shiraz", id: 115019, country: "IR", names: ["شیراز", "shiraz"], center: [29.61, 52.53] },
  { key: "mashhad", id: 124665, country: "IR", names: ["مشهد", "mashhad"], center: [36.30, 59.61] },
  { key: "yazd", id: 111822, country: "IR", names: ["یزد", "yazd"], center: [31.90, 54.37] },
  { key: "paris", id: 2988507, country: "FR", names: ["پاریس", "paris"], center: [48.85, 2.35] },
  { key: "istanbul", id: 745044, country: "TR", names: ["استانبول", "istanbul", "i̇stanbul"], center: [41.01, 28.95] }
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
const unitToggle = document.querySelector("#unit-toggle");
const weatherPanel = document.querySelector("#weather");
const currentCard = document.querySelector("#current-card");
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
    admin1: typeof result.admin1 === "string" ? result.admin1 : ""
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
  if (includeProvince && typeof city.admin1 === "string" && city.admin1) {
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

// Render a shared inline message with a decorative icon and plain text.
function renderFeedback(element, message, kind) {
  element.dataset.kind = kind;
  element.replaceChildren();
  if (!message) return;
  if (kind !== "results") {
    const symbols = { error: "error", validation: "error", cached: "info", stale: "warning", progress: "loading" };
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.classList.add("feedback-icon");
    const symbol = document.createElementNS("http://www.w3.org/2000/svg", "use");
    symbol.setAttribute("href", "#feedback-" + symbols[kind]);
    icon.append(symbol);
    element.append(icon);
  }
  const text = document.createElement("span");
  text.className = "feedback-text";
  text.textContent = message;
  element.append(text);
}

// Announce progress, results, and errors without interrupting keyboard use.
function showStatus(message, kind = "") {
  renderFeedback(statusLine, message, kind || (message ? "progress" : ""));
  if (kind === "validation") {
    queryInput.setAttribute("aria-invalid", "true");
    queryInput.setAttribute("aria-describedby", "search-status");
  } else {
    queryInput.removeAttribute("aria-invalid");
    queryInput.removeAttribute("aria-describedby");
  }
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

// Close choices and their announcement when the query is edited or dismissed.
function dismissResults() {
  clearResults();
  if (statusLine.dataset.kind === "results") showStatus("");
}

// Return keyboard focus to the query when Escape closes its result list.
function dismissResultsWithEscape(event) {
  if (event.key === "Escape" && !resultsList.hidden) {
    dismissResults();
    queryInput.focus();
  }
}

// Close the submitted result list when a click leaves the search form.
function dismissResultsOutside(event) {
  if (!resultsList.hidden && !form.contains(event.target)) dismissResults();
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

// Show all valid matches and let the visitor decide among them.
function renderResults(cities) {
  for (const city of cities) {
    const item = document.createElement("li");
    const button = cityButton(city, "");
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("viewBox", "0 0 24 24");
    const symbol = document.createElementNS("http://www.w3.org/2000/svg", "use");
    symbol.setAttribute("href", "#pin");
    icon.append(symbol);
    const label = document.createElement("span");
    label.className = "result-label";
    const name = document.createElement("bdi");
    name.textContent = city.name;
    label.append(name);
    const metadata = [city.admin1, city.country].filter(Boolean).join("، ");
    if (metadata) {
      const details = document.createElement("small");
      details.dir = "auto";
      details.textContent = metadata;
      label.append(details);
    }
    button.append(icon, label);
    item.append(button);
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
  return matches === 1 ? city.name : cityLabel(city, true);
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
  const inputValue = queryInput.value;
  const query = inputValue.trim();
  if (!query) {
    showStatus("نام شهر را وارد کنید.", "validation");
    return;
  }

  setBusy(true);
  showStatus("در حال جست‌وجوی شهر…");
  try {
    const data = await requestJson(searchEndpoint, { name: query, count: "5", language: "fa" });
    if (queryInput.value !== inputValue) {
      showStatus("");
      return;
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid geocoding response");
    if (data.results !== undefined && !Array.isArray(data.results)) throw new Error("Invalid city results");

    const cities = [];
    for (const result of (data.results || []).slice(0, 5)) {
      if (validCity(result)) cities.push(cityDetails(result));
    }

    if (cities.length === 0) {
      clearWeather();
      showStatus("شهری با این نام پیدا نشد", "error");
    } else if (cities.length === 1) {
      await getWeather(cities[0]);
    } else {
      renderResults(cities);
      showStatus("یکی از شهرهای زیر را انتخاب کنید.", "results");
    }
  } catch {
    if (queryInput.value === inputValue) {
      showStatus("جست‌وجوی شهر انجام نشد. دوباره تلاش کنید.", "error");
    } else {
      showStatus("");
    }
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
  if (!kind) {
    renderFeedback(cacheStatus, "", kind);
    return;
  }
  if (kind !== "stale" && age < 60000) {
    renderFeedback(cacheStatus, "حافظهٔ موقت · کمتر از یک دقیقه پیش", kind);
    return;
  }
  const minutes = numbers.format(Math.floor(age / 60000));
  const prefix = kind === "stale" ? "داده‌ی قدیمی" : "حافظهٔ موقت";
  renderFeedback(cacheStatus, prefix + " · دریافت‌شده " + minutes + " دقیقه پیش", kind);
}

// Restore the search invitation when no forecast belongs to the requested result.
function clearWeather() {
  weatherPanel.hidden = true;
  document.querySelector("#empty-state").hidden = false;
  displayedCity = null;
  displayedForecast = null;
  describeCache("");
}

// Prefer fresh cache data, then the live API, then this city's stale data.
async function getWeather(city) {
  const inputValue = queryInput.value;
  const key = "forecast:" + coordinates(city);
  const saved = readCache(key);
  const age = saved ? Date.now() - saved.savedAt : Infinity;
  if (age < cacheLifetime) {
    displayWeather(city, saved.data, inputValue);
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
      displayWeather(city, saved.data, inputValue);
      describeCache("stale", Date.now() - saved.savedAt);
    } else {
      clearWeather();
    }
    return;
  }

  writeStorage(key, { savedAt: Date.now(), data });
  displayWeather(city, data, inputValue);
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
  const code = normalizedName(city.country_code).toUpperCase();
  for (const scene of art) {
    const countryMatches = code ? code === scene.country :
      countryNames[scene.country].includes(normalizedName(city.country));
    const nearby = Math.abs(city.latitude - scene.center[0]) < .4 &&
      Math.abs(city.longitude - scene.center[1]) < .4;
    if (nearby && (city.id === scene.id && (!code || countryMatches) ||
        countryMatches && scene.names.includes(normalizedName(city.name)))) return scene.key;
  }
  return "generic";
}

// Describe the city's weather to CSS without selecting an image in JavaScript.
function renderScene(city, current, info) {
  currentCard.dataset.city = cityArt(city);
  currentCard.classList.toggle("night", current.is_day === 0);
  currentCard.classList.toggle("unknown-light", current.is_day !== 0 && current.is_day !== 1);
  currentCard.classList.toggle("rain-weather", info.scene === "rain");
  currentCard.classList.toggle("snow-weather", info.scene === "snow");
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
    const unknownLabel = card.querySelector(".unknown-condition");
    unknownLabel.hidden = info !== unknownWeather;
    unknownLabel.textContent = info === unknownWeather ? info.label : "";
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
function displayWeather(city, data, inputValue) {
  if (queryInput.value === inputValue) queryInput.value = city.name;
  displayedCity = city;
  displayedForecast = data;
  const current = data.current;
  const info = weatherInfo(current.weather_code);
  document.querySelector("#location").textContent = cityLabel(city, false);
  document.querySelector("#current-icon").setAttribute("href", "#" + (current.is_day === 0 && info.nightIcon || info.icon));
  document.querySelector("#condition").textContent = info.label;
  document.querySelector("#humidity").textContent = numbers.format(current.relative_humidity_2m) + "%";
  document.querySelector("#wind-speed").textContent = numbers.format(current.wind_speed_10m) + " km/h";
  renderScene(city, current, info);
  renderTemperatures();
  renderForecast(data.daily);
  weatherPanel.hidden = false;
  document.querySelector("#empty-state").hidden = true;
  rememberCity(city);
}

// Use the pressed state to indicate that Fahrenheit is active.
function updateUnitToggle() {
  unitToggle.setAttribute("aria-pressed", String(unit === "F"));
}

// Switch units without fetching weather or replacing the scene.
function changeUnit() {
  unit = unit === "C" ? "F" : "C";
  writeStorage("unit", unit);
  updateUnitToggle();
  if (displayedForecast) {
    renderTemperatures();
    renderForecast(displayedForecast.daily);
  }
}

form.addEventListener("submit", searchCities);
queryInput.addEventListener("input", dismissResults);
document.addEventListener("keydown", dismissResultsWithEscape);
document.addEventListener("click", dismissResultsOutside);
unitToggle.addEventListener("click", changeUnit);
updateUnitToggle();
renderRecents();
