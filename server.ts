import express from "express";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { createClient } from "@supabase/supabase-js";
import dotenv from "dotenv";

dotenv.config();

const PORT = 3000;
const DB_FILE_PATH = path.join(process.cwd(), "data", "registrations.json");

// Ensure data directory exists
const dataDir = path.join(process.cwd(), "data");
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// Initial/default registrations
if (!fs.existsSync(DB_FILE_PATH)) {
  fs.writeFileSync(DB_FILE_PATH, JSON.stringify([], null, 2), "utf8");
}

interface Registration {
  id: string;
  name: string;
  contactNumber: string;
  email: string;
  residentialArea: string;
  residentialAreaOther?: string;
  diseases: string[];
  diseaseOther?: string;
  yogaFrequency: string;
  couponNumber: string;
  certificateRef: string;
  registeredAt: string;
}

// Initialize Supabase if credentials exist
const SUPABASE_URL = process.env.SUPABASE_URL || "https://cxpzssgnrpzdoxsawkcy.supabase.co";
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_YJzZadCU5_bs41yGkImDcw_h0hEtW9H";

let supabase: any = null;
if (SUPABASE_URL && SUPABASE_ANON_KEY) {
  try {
    supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    console.log("Supabase client initialized with URL:", SUPABASE_URL);
  } catch (err) {
    console.error("Failed to initialize Supabase client:", err);
  }
}

// Read local database helper
function readDb(): Registration[] {
  try {
    if (fs.existsSync(DB_FILE_PATH)) {
      const content = fs.readFileSync(DB_FILE_PATH, "utf8");
      return JSON.parse(content);
    }
  } catch (error) {
    console.error("Error reading DB:", error);
  }
  return [];
}

// Write local database helper
function writeDb(data: Registration[]): void {
  try {
    fs.writeFileSync(DB_FILE_PATH, JSON.stringify(data, null, 2), "utf8");
  } catch (error) {
    console.error("Error writing DB:", error);
  }
}

// Normalize items fetched from Supabase (supporting both snake_case and camelCase table column formats)
function normalizeRegistration(item: any): Registration {
  let diseasesList: string[] = [];
  if (Array.isArray(item.diseases)) {
    diseasesList = item.diseases;
  } else if (typeof item.diseases === "string") {
    try {
      diseasesList = JSON.parse(item.diseases);
    } catch {
      // Split by comma if string is plain comma separated list
      diseasesList = item.diseases.split(",").map((s: string) => s.trim());
    }
  }

  return {
    id: String(item.id),
    name: item.name || "",
    contactNumber: item.contactNumber || item.contact_number || "",
    email: item.email || "",
    residentialArea: item.residentialArea || item.residential_area || "",
    residentialAreaOther: item.residentialAreaOther || item.residential_area_other || "",
    diseases: diseasesList,
    diseaseOther: item.diseaseOther || item.disease_other || "",
    yogaFrequency: item.yogaFrequency || item.yoga_frequency || "",
    couponNumber: item.couponNumber || item.coupon_number || "",
    certificateRef: item.certificateRef || item.certificate_ref || "",
    registeredAt: item.registeredAt || item.registered_at || new Date().toISOString(),
  };
}

// Helper to generate unique coupon number
function generateCouponNumber(count: number): string {
  // Pad the count to make a sequential 5-digit number
  const padded = String(count + 1).padStart(5, "0");
  return `AH-IYD26-${padded}`;
}

async function startServer() {
  const app = reportAppErrors(express());
  app.use(express.json());

  // API Routes

  // Submit registration
  app.post("/api/register", async (req, res) => {
    try {
      const {
        name,
        contactNumber,
        email,
        residentialArea,
        residentialAreaOther,
        diseases,
        diseaseOther,
        yogaFrequency,
      } = req.body;

      // Basic validations
      if (!name || !contactNumber || !email || !residentialArea || !diseases || !yogaFrequency) {
        return res.status(400).json({ error: "Required fields are missing." });
      }

      const searchName = name.trim().toLowerCase();
      const searchContact = contactNumber.trim();

      let existing: Registration | null = null;
      let useLocalFallback = false;

      // Double-check duplicates in Supabase
      if (supabase) {
        try {
          const { data, error } = await supabase
            .from("registrations")
            .select("*");

          if (error) {
            console.warn("Supabase check error (fallback active):", error.message);
            if (error.code === "42P01") {
              useLocalFallback = true;
            } else {
              throw error;
            }
          } else if (data) {
            const match = data.find((row: any) => {
              const rowName = String(row.name || "").trim().toLowerCase();
              const rowContact = String(row.contactNumber || row.contact_number || "").trim();
              return rowName === searchName && rowContact === searchContact;
            });
            if (match) {
              existing = normalizeRegistration(match);
            }
          }
        } catch (supabaseErr: any) {
          console.error("Supabase duplicate check failure:", supabaseErr.message || supabaseErr);
          useLocalFallback = true;
        }
      } else {
        useLocalFallback = true;
      }

      // Check duplicate contact number locally if Supabase error occurred or returned empty
      if (useLocalFallback || !existing) {
        const registrations = readDb();
        const localMatch = registrations.find(
          (r) => r.contactNumber.trim() === searchContact && r.name.toLowerCase().trim() === searchName
        );
        if (localMatch) {
          existing = localMatch;
        }
      }

      if (existing) {
        return res.json({
          success: true,
          isDuplicate: true,
          registration: existing,
          message: "You are already registered! Retrieving your existing coupon.",
        });
      }

      // Determine sequence count for generating sequential coupon number
      let registrationsCount = 0;
      if (supabase && !useLocalFallback) {
        try {
          const { count, error } = await supabase
            .from("registrations")
            .select("*", { count: "exact", head: true });
          if (!error && count !== null) {
            registrationsCount = count;
          } else {
            registrationsCount = readDb().length;
          }
        } catch {
          registrationsCount = readDb().length;
        }
      } else {
        registrationsCount = readDb().length;
      }

      // Generate credentials
      const couponNumber = generateCouponNumber(registrationsCount);
      const id = Date.now().toString() + Math.random().toString(36).substr(2, 5);

      const newReg: Registration = {
        id,
        name,
        contactNumber,
        email,
        residentialArea,
        residentialAreaOther,
        diseases,
        diseaseOther,
        yogaFrequency,
        couponNumber,
        certificateRef: couponNumber, // link to certificate
        registeredAt: new Date().toISOString(),
      };

      // Store in Supabase
      if (supabase && !useLocalFallback) {
        try {
          const { error } = await supabase.from("registrations").insert([
            {
              id: newReg.id,
              name: newReg.name,
              contactNumber: newReg.contactNumber,
              contact_number: newReg.contactNumber,
              email: newReg.email,
              residentialArea: newReg.residentialArea,
              residential_area: newReg.residentialArea,
              residentialAreaOther: newReg.residentialAreaOther,
              residential_area_other: newReg.residentialAreaOther,
              diseases: newReg.diseases,
              diseaseOther: newReg.diseaseOther,
              disease_other: newReg.diseaseOther,
              yogaFrequency: newReg.yogaFrequency,
              yoga_frequency: newReg.yogaFrequency,
              couponNumber: newReg.couponNumber,
              coupon_number: newReg.couponNumber,
              certificateRef: newReg.certificateRef,
              certificate_ref: newReg.certificateRef,
              registeredAt: newReg.registeredAt,
              registered_at: newReg.registeredAt,
            }
          ]);

          if (error) {
            console.error("Supabase insertion error:", error.message);
            if (error.code !== "42P01") {
              throw error;
            }
          } else {
            console.log("Successfully wrote registration to Supabase database:", newReg.id);
          }
        } catch (err: any) {
          console.error("Supabase write failure, system fell back to local file:", err.message || err);
        }
      }

      // Save to local DB file either as backup or fallback source of truth
      const registrationsEnv = readDb();
      registrationsEnv.push(newReg);
      writeDb(registrationsEnv);

      res.status(201).json({
        success: true,
        isDuplicate: false,
        registration: newReg,
      });
    } catch (error: any) {
      console.error("Registration error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Download/retrieve certificate by name and contact
  app.get("/api/download", async (req, res) => {
    try {
      const { name, contactNumber } = req.query;
      if (!name || !contactNumber) {
        return res.status(400).json({ error: "Name and contact number are required." });
      }

      const searchName = String(name).trim().toLowerCase();
      const searchContact = String(contactNumber).trim();

      let match: Registration | null = null;
      let useLocal = false;

      // Query from Supabase
      if (supabase) {
        try {
          const { data, error } = await supabase
            .from("registrations")
            .select("*");

          if (error) {
            if (error.code === "42P01") {
              useLocal = true;
            } else {
              throw error;
            }
          } else if (data) {
            const matchedItem = data.find((row: any) => {
              const rName = String(row.name || "").trim().toLowerCase();
              const rContact = String(row.contactNumber || row.contact_number || "").trim();
              return rName === searchName && rContact === searchContact;
            });

            if (matchedItem) {
              match = normalizeRegistration(matchedItem);
            }
          }
        } catch (err) {
          console.error("Supabase retrieval error (falling back to JSON):", err);
          useLocal = true;
        }
      } else {
        useLocal = true;
      }

      // Local lookup as primary fallback or general record search
      if (useLocal || !match) {
        const registrations = readDb();
        const localMatch = registrations.find(
          (r) =>
            r.name.trim().toLowerCase() === searchName &&
            r.contactNumber.trim() === searchContact
        );
        if (localMatch) {
          match = localMatch;
        }
      }

      if (match) {
        res.json({ success: true, registration: match });
      } else {
        res.status(404).json({ error: "No matching registration found. Please check details or register." });
      }
    } catch (error) {
      console.error("Retrieve error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Admin login
  app.post("/api/admin/login", (req, res) => {
    const { username, password } = req.body;
    if (username === "admin" && password === "AnantaYoga2026!") {
      res.json({ success: true, token: "AY26-ADMIN-SECURE-TOKEN-XYZ" });
    } else {
      res.status(401).json({ error: "Invalid admin username or password." });
    }
  });

  // Get all registrations - Admin only
  app.get("/api/admin/registrations", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader !== "Bearer AY26-ADMIN-SECURE-TOKEN-XYZ") {
      return res.status(403).json({ error: "Unauthorized access" });
    }

    let useLocal = false;
    let items: Registration[] = [];

    if (supabase) {
      try {
        const { data, error } = await supabase
          .from("registrations")
          .select("*");

        if (error) {
          if (error.code === "42P01") {
            useLocal = true;
          } else {
            throw error;
          }
        } else if (data) {
          items = data.map(normalizeRegistration);
          // Sort items by date descending custom sort
          items.sort((a, b) => new Date(b.registeredAt).getTime() - new Date(a.registeredAt).getTime());
        }
      } catch (err: any) {
        console.error("Supabase admin list fetch failed:", err);
        useLocal = true;
      }
    } else {
      useLocal = true;
    }

    if (useLocal || items.length === 0) {
      items = readDb();
    }

    res.json({ success: true, registrations: items });
  });

  // Delete registration - Admin utility
  app.delete("/api/admin/registrations/:id", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader !== "Bearer AY26-ADMIN-SECURE-TOKEN-XYZ") {
      return res.status(403).json({ error: "Unauthorized access" });
    }

    const { id } = req.params;
    let deletedLocal = false;

    // Delete locally
    let registrations = readDb();
    const initialLen = registrations.length;
    registrations = registrations.filter((r) => r.id !== id);
    if (registrations.length < initialLen) {
      writeDb(registrations);
      deletedLocal = true;
    }

    let deletedSupabase = false;
    if (supabase) {
      try {
        const { error } = await supabase.from("registrations").delete().eq("id", id);
        if (!error) {
          deletedSupabase = true;
        }
      } catch (err) {
        console.error("Failed to delete from Supabase:", err);
      }
    }

    if (deletedLocal || deletedSupabase) {
      res.json({ success: true, message: "Registration deleted successfully" });
    } else {
      res.status(404).json({ error: "Registration not found" });
    }
  });

  // Supabase Diagnostics Status Endpoint
  app.get("/api/admin/supabase-status", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader !== "Bearer AY26-ADMIN-SECURE-TOKEN-XYZ") {
      return res.status(403).json({ error: "Unauthorized access" });
    }

    const configured = !!process.env.SUPABASE_URL && !!process.env.SUPABASE_ANON_KEY;
    let connectionStatus = "disconnected";
    let dbError: string | null = null;
    let tableExists = false;

    if (supabase) {
      try {
        const { data, error } = await supabase
          .from("registrations")
          .select("id")
          .limit(1);

        if (error) {
          dbError = error.message;
          if (error.code === "42P01") {
            connectionStatus = "table_missing";
          } else {
            connectionStatus = "permission_or_network_error";
          }
        } else {
          connectionStatus = "connected";
          tableExists = true;
        }
      } catch (err: any) {
        dbError = err.message || String(err);
        connectionStatus = "error";
      }
    } else {
      connectionStatus = "missing_env";
    }

    res.json({
      success: true,
      supabase: {
        url: SUPABASE_URL,
        configured,
        connectionStatus,
        tableExists,
        error: dbError,
        sqlCode: `CREATE TABLE IF NOT EXISTS public.registrations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  "contactNumber" TEXT NOT NULL,
  email TEXT NOT NULL,
  "residentialArea" TEXT NOT NULL,
  "residentialAreaOther" TEXT,
  diseases TEXT[] NOT NULL DEFAULT '{}',
  "diseaseOther" TEXT,
  "yogaFrequency" TEXT NOT NULL,
  "couponNumber" TEXT NOT NULL,
  "certificateRef" TEXT NOT NULL,
  "registeredAt" TEXT NOT NULL
);

-- Disable Row Level Security (RLS) to support public read/write access
ALTER TABLE public.registrations DISABLE ROW LEVEL SECURITY;`
      }
    });
  });

  // Serve fonts/images if they are statically placed (just in case they exist)
  const publicDir = path.join(process.cwd(), "public");
  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir));
  }

  // Vite Integration
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Production static serving
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

// Simple wrapper helper for custom error printing
function reportAppErrors(appInstance: any) {
  return appInstance;
}

startServer();
