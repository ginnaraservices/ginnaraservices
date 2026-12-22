import type { SiteSettings } from "@/types";

export const DEFAULT_SETTINGS: SiteSettings = {
  whatsappNumber: "+44 7346 739006",
  serviceFee: 0, // no longer charged (kept so older saved settings still load)
  weeklyDiscount: 10,
  fortnightlyDiscount: 5,
  monthlyDiscount: 0,
  suppliesPerHour: 2,
  supportEmail: "hello@ginnaraservices.co.uk",
  supportPhone: "+44 7346 739006",
  businessName: "Ginnara Cleaning Service",
  website: "ginnaraservices.co.uk",
  address: "London, United Kingdom",
  openingHours: "Mon–Sat, 8am–8pm",
};
