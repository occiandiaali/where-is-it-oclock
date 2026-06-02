require("dotenv").config();
const express = require("express");
const moment = require("moment-timezone");
const session = require("express-session");
const expressLayouts = require("express-ejs-layouts");

const tzCities = require("./timezoneCities.json");

const app = express();
app.set("view engine", "ejs");
app.use(express.static("public"));
app.use(express.urlencoded({ extended: true }));
app.use(expressLayouts);
app.set("layout", "layout");

app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: true,
  }),
);

const OPENWEATHER_KEY = process.env.OPENWEATHER_KEY;
const GEONAMES_USER = process.env.GEONAMES_USER;
const PORT = process.env.PORT;

// Simple in-memory cache
const cache = {
  cities: new Map(), // key: timezone, value: { cityData, timestamp }
  weather: new Map(), // key: lat,lon, value: { weatherData, timestamp }
};

// Cache settings
const CACHE_TTL = 1000 * 60 * 10; // 10 minutes

// Helper: fetch with timeout
async function fetchWithTimeout(url, options = {}, timeout = 5000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);
  try {
    const resp = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(id);
    return resp;
  } catch (err) {
    clearTimeout(id);
    throw err;
  }
}

// // Primary: GeoNames, Fallback: Nominatim
async function getCityForTimezone(tz) {
  // Check cache
  const cached = cache.cities.get(tz);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    //console.log(`[CACHE HIT] City for ${tz}`);
    return cached.cityData;
  }

  //console.log(`[CACHE MISS] City for ${tz}`);
  const cityName = tzCities[tz] || tz.split("/").pop().replace("_", " ");

  const tryGeoNames = async () => {
    const resp = await fetchWithTimeout(
      `http://api.geonames.org/searchJSON?q=${encodeURIComponent(cityName)}&maxRows=1&username=${GEONAMES_USER}`,
    );
    if (!resp.ok) throw new Error(`GeoNames error ${resp.status}`);
    const data = await resp.json();
    return data.geonames[0];
  };

  const tryNominatim = async () => {
    const resp = await fetchWithTimeout(
      `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(cityName)}&limit=1`,
      { headers: { "User-Agent": "NoonClocksApp/1.0" } },
    );
    if (!resp.ok) throw new Error(`Nominatim error ${resp.status}`);
    const data = await resp.json();
    return data[0];
  };

  let cityData;
  try {
    cityData = await tryGeoNames();
  } catch (err) {
    // console.warn(`GeoNames failed for ${tz}, trying Nominatim...`);
    cityData = await tryNominatim();
  }

  // Save to cache
  cache.cities.set(tz, { cityData, timestamp: Date.now() });
  return cityData;
}

app.get("/", async (req, res) => {
  try {
    const nowUTC = moment.utc();

    // Get time from query or default
    const targetTime =
      typeof req.query.time === "string" ? req.query.time : "12:00";

    // Validate format HH:MM
    const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
    if (!timeRegex.test(targetTime)) {
      return res.render("index", {
        cities: [],
        targetTime,
        error: "Invalid time format. Please use HH:MM (e.g., 09:45).",
      });
    }

    const [targetHour, targetMinute] = targetTime.split(":").map(Number);

    const timezones = moment.tz.names();
    const matchingZones = timezones.filter((tz) => {
      const local = nowUTC.clone().tz(tz);
      return local.hour() === targetHour && local.minute() === targetMinute;
    });

    const cities = [];
    for (let tz of matchingZones) {
      try {
        const city = await getCityForTimezone(tz);
        if (city) {
          const lat = city.lat || city.latitude;
          const lon = city.lon || city.lng || city.longitude;

          const name =
            city.toponymName ||
            city.name ||
            (city.display_name ? city.display_name.split(",")[0] : "Unknown");

          const country = city.countryName || city.country || "";

          const key = `${lat},${lon}`;
          const cachedWeather = cache.weather.get(key);
          let weatherData;

          if (
            cachedWeather &&
            Date.now() - cachedWeather.timestamp < CACHE_TTL
          ) {
            // console.log(`[CACHE HIT] Weather for ${key}`);
            weatherData = cachedWeather.weatherData;
          } else {
            //  console.log(`[CACHE MISS] Weather for ${key}`);
            const weatherResp = await fetchWithTimeout(
              `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${OPENWEATHER_KEY}&units=metric`,
            );
            if (!weatherResp.ok)
              throw new Error(`Weather API error ${weatherResp.status}`);
            weatherData = await weatherResp.json();
            cache.weather.set(key, { weatherData, timestamp: Date.now() });
          }

          cities.push({
            name,
            // country:
            //   city.countryName || // GeoNames
            //   (city.address && city.address.country) || // Nominatim
            //   city.countryCode || // fallback
            //   (city.address && city.address.country_code
            //     ? city.address.country_code.toUpperCase()
            //     : null) ||
            //   "N/A",
            country:
              (city.address && city.address.country) || // Nominatim
              city.countryName || // GeoNames
              city.countryCode || // fallback
              "N/A",
            timezone: tz,
            weather: weatherData.weather[0].description,
            temp: weatherData.main.temp,
            providerUsed: city.toponymName ? "GeoNames" : "Nominatim",
            lat,
            lon,
            icon: weatherData.weather[0].icon, // e.g. "01d"
            population: city.population || "N/A",
          });
        }
      } catch (err) {
        console.error(`Error fetching data for ${tz}:`, err.message);
      }
    }

    res.render("index", { cities, targetTime, error: null });
  } catch (err) {
    console.error(err);
    res.render("index", {
      cities: [],
      targetTime: "12:00",
      error: "Something went wrong.",
    });
  }
});

app.get("/about", (req, res) => res.render("about"));
// app.get("/location/:name", (req, res) =>
//   res.render("location", { name: req.params.name }),
// );
app.get("/location", async (req, res) => {
  try {
    const { name, country, lat, lon, timezone, providerUsed } = req.query;

    const weatherResp = await fetchWithTimeout(
      `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${OPENWEATHER_KEY}&units=metric`,
    );
    const weatherData = await weatherResp.json();

    const city = {
      name,
      country,
      lat,
      lon,
      timezone,
      weather: weatherData.weather[0].description,
      temp: weatherData.main.temp,
      providerUsed,
      localTime: moment().tz(timezone).format("HH:mm"),
      sunrise: moment
        .unix(weatherData.sys.sunrise)
        .tz(timezone)
        .format("HH:mm"),
      sunset: moment.unix(weatherData.sys.sunset).tz(timezone).format("HH:mm"),
      population: req.query.population || "N/A",
      icon: weatherData.weather[0].icon, // e.g. "10d"
    };

    res.render("location", { city });
  } catch (err) {
    console.error(err);
    res.render("location", {
      city: null,
      error: "Could not load city details.",
    });
  }
});

app.listen(PORT, () =>
  console.log("Server running on http://localhost:", PORT),
);
