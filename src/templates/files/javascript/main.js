import cities from './data/cities.json';
import { average, groupBy } from './stats.js';

// Run this file with the yellow button above, or type "run main.js" below.

console.log(`Looking at ${cities.length} cities\n`);

const byContinent = groupBy(cities, (city) => city.continent);

const report = Object.entries(byContinent).map(([continent, list]) => ({
  continent,
  cities: list.length,
  'people (millions)': Number(list.reduce((sum, city) => sum + city.population, 0).toFixed(1)),
  'average °C': Number(average(list.map((city) => city.temperature)).toFixed(1)),
}));

console.table(report);

const warmest = cities.toSorted((a, b) => b.temperature - a.temperature)[0];
console.log(`The warmest city is ${warmest.name}, with ${warmest.temperature} °C on average.`);
