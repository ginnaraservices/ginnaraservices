import type { City } from "@/types";
import { IMG } from "./images";

export const CITIES: City[] = [
  {
    slug: "london",
    name: "London",
    region: "Greater London",
    image: IMG.londonBus,
    pros: 1240,
    avgRating: 4.9,
    hourlyFrom: 16.5,
    postcodes: ["E", "EC", "N", "NW", "SE", "SW", "W", "WC", "BR", "CR", "DA", "EN", "HA", "IG", "KT", "RM", "SM", "TW", "UB"],
    areas: ["Clapham", "Islington", "Hackney", "Camden", "Brixton", "Wimbledon", "Greenwich", "Shoreditch", "Fulham", "Ealing", "Richmond", "Stratford"],
    intro:
      "From Victorian terraces in Clapham to riverside flats in Canary Wharf, our London cleaners know the city's homes inside out.",
    highlight: "Pros available from tomorrow in every London borough",
  },
  {
    slug: "manchester",
    name: "Manchester",
    region: "Greater Manchester",
    image: IMG.interiorD,
    pros: 380,
    avgRating: 4.9,
    hourlyFrom: 16.5,
    postcodes: ["M", "SK", "OL", "BL", "WA", "WN"],
    areas: ["Didsbury", "Chorlton", "Ancoats", "Salford Quays", "Sale", "Stockport", "Prestwich", "Altrincham"],
    intro:
      "Ancoats apartments, Didsbury semis or Salford Quays new-builds — Manchester's cleaners bring northern warmth and serious attention to detail.",
    highlight: "Most booked: fortnightly residential cleaning",
  },
  {
    slug: "birmingham",
    name: "Birmingham",
    region: "West Midlands",
    image: IMG.interiorE,
    pros: 310,
    avgRating: 4.8,
    hourlyFrom: 16.5,
    postcodes: ["B", "WS", "WV", "DY", "CV"],
    areas: ["Edgbaston", "Moseley", "Harborne", "Jewellery Quarter", "Solihull", "Sutton Coldfield", "Kings Heath"],
    intro:
      "Birmingham families trust Ginnara pros for everything from weekly tidy-ups in Harborne to move-out cleans in the Jewellery Quarter.",
    highlight: "End-of-tenancy demand up 40% this autumn",
  },
  {
    slug: "bristol",
    name: "Bristol",
    region: "South West",
    image: IMG.interiorA,
    pros: 190,
    avgRating: 4.9,
    hourlyFrom: 16.5,
    postcodes: ["BS", "BA"],
    areas: ["Clifton", "Redland", "Bishopston", "Southville", "Bedminster", "Cotham"],
    intro: "Colourful terraces and Georgian flats across Bristol, cleaned with eco-friendly products as standard.",
    highlight: "Eco products used in 70% of Bristol bookings",
  },
  {
    slug: "leeds",
    name: "Leeds",
    region: "West Yorkshire",
    image: IMG.interiorG,
    pros: 175,
    avgRating: 4.8,
    hourlyFrom: 16.5,
    postcodes: ["LS", "WF", "BD", "HG"],
    areas: ["Headingley", "Chapel Allerton", "Roundhay", "Horsforth", "Kirkstall"],
    intro: "From student lets in Headingley to family homes in Roundhay, Leeds pros are ready when you are.",
    highlight: "Popular for student-house move-out cleans",
  },
  {
    slug: "liverpool",
    name: "Liverpool",
    region: "Merseyside",
    image: IMG.interiorH,
    pros: 160,
    avgRating: 4.9,
    hourlyFrom: 16.5,
    postcodes: ["L", "CH", "WA"],
    areas: ["Allerton", "Woolton", "Baltic Triangle", "Crosby", "Wavertree"],
    intro: "Liverpool's friendliest cleaners for docklands apartments and Woolton family homes alike.",
    highlight: "Office cleaning in the Baltic Triangle",
  },
  {
    slug: "milton-keynes",
    name: "Milton Keynes",
    region: "Buckinghamshire",
    image: IMG.houseModern,
    pros: 95,
    avgRating: 4.9,
    hourlyFrom: 16.5,
    postcodes: ["MK"],
    areas: ["Bletchley", "Wolverton", "Newport Pagnell", "Stony Stratford", "Central MK"],
    intro: "Modern family homes across Milton Keynes, kept sparkling by local pros.",
    highlight: "Office cleaning is the fastest-growing service here",
  },
];

export const cityBySlug = (slug: string) => CITIES.find((c) => c.slug === slug);

/** Outward postcode prefixes we pretend to cover in the demo */
export const COVERED_PREFIXES = Array.from(new Set(CITIES.flatMap((c) => c.postcodes)));

export const DEMO_POSTCODES = [
  { postcode: "SW4 7AA", area: "Clapham, London" },
  { postcode: "N1 9GU", area: "Islington, London" },
  { postcode: "E8 3DL", area: "Hackney, London" },
  { postcode: "M20 2RN", area: "Didsbury, Manchester" },
  { postcode: "B15 2TT", area: "Edgbaston, Birmingham" },
  { postcode: "BS8 1QU", area: "Clifton, Bristol" },
  { postcode: "LS6 3HN", area: "Headingley, Leeds" },
  { postcode: "L25 5JF", area: "Woolton, Liverpool" },
  { postcode: "CR0 1NX", area: "Croydon, London" },
  { postcode: "MK9 2FP", area: "Central Milton Keynes" },
];
