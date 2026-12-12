import { z } from "zod";

// Client-side validation mirrors the server rules for usability only. The
// server (Edge Functions + database constraints) enforces them again.

export const LOCATIONS = ["Wien", "Graz", "Linz", "Salzburg", "Innsbruck"] as const;
export const CATEGORIES = ["mini", "compact", "suv", "van", "premium"] as const;
export const COUNTRIES = ["AT", "DE", "CH", "IT", "HU", "CZ", "SK", "SI"] as const;

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.");

export const SearchSchema = z
  .object({
    location: z.enum(LOCATIONS),
    start: isoDay,
    end: isoDay,
    category: z.enum(CATEGORIES).optional(),
  })
  .refine((v) => v.end > v.start, { message: "Return date must be after the pick-up date.", path: ["end"] })
  .refine(
    (v) => (Date.parse(v.end) - Date.parse(v.start)) / 86_400_000 <= 30,
    { message: "A rental can last at most 30 days.", path: ["end"] },
  );

export const SignUpSchema = z.object({
  displayName: z.string().trim().min(1, "Enter a name.").max(60).regex(/^[^<>]*$/, "No < or > please."),
  email: z.email("Enter a valid email address.").max(254),
  password: z
    .string()
    .min(12, "At least 12 characters.")
    .max(72, "At most 72 characters.")
    .regex(/[a-z]/, "Needs a lowercase letter.")
    .regex(/[A-Z]/, "Needs an uppercase letter.")
    .regex(/\d/, "Needs a digit."),
});

export const SignInSchema = z.object({
  email: z.email("Enter a valid email address.").max(254),
  password: z.string().min(1, "Enter your password.").max(72),
});

export const PhoneSchema = z.object({
  phone: z.string().trim().min(4, "Enter a phone number.").max(32).regex(/^[+\d\s()/-]+$/, "Digits only."),
  country: z.enum(COUNTRIES),
});

export const CodeSchema = z.string().regex(/^\d{6}$/, "The code has 6 digits.");

export const CarSchema = z.object({
  provider_id: z.uuid(),
  model: z.string().trim().min(2).max(80).regex(/^[^<>]*$/),
  category: z.enum(CATEGORIES),
  location: z.enum(LOCATIONS),
  seats: z.coerce.number().int().min(2).max(9),
  transmission: z.enum(["manual", "automatic"]),
  fuel: z.enum(["petrol", "diesel", "hybrid", "electric"]),
  daily_price_cents: z.coerce.number().int().min(1000).max(100000),
});

export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Invalid input.";
}
