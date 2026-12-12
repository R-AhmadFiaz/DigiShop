// Port of the Express backend's src/createAdmin.ts (`node dist/createAdmin.js`): creates the first
// ADMIN user from ADMIN_USERNAME, ADMIN_EMAIL and ADMIN_PASSWORD unless an admin already exists.
// Uses the same User model (password hashing included) and MONGO_DB_URI + /inventory-store address
// as the server. Like `import "dotenv/config"`, it reads .env.local / .env without overriding
// variables already set. It writes to whatever database MONGO_DB_URI names: check it first.
//
//   node scripts/create-admin.mjs
import fs from "node:fs";
import { parseEnv } from "node:util";

for (const file of [".env.local", ".env"]) {
    if (!fs.existsSync(file)) continue;
    for (const [name, value] of Object.entries(parseEnv(fs.readFileSync(file, "utf8")))) process.env[name] ??= value;
}
// Loaded after the environment: the models read token settings when they are imported.
const { connectDB } = await import("#server/db/database.ts");
const { User } = await import("#server/models/user.model.ts");
const { default: mongoose } = await import("mongoose");

const createAdmin = async () => {
    try {
        await connectDB();

        const existingAdmin = await User.findOne({
            role: "ADMIN"
        });

        if (existingAdmin) {
            console.log("Admin already exists:", existingAdmin.email);
            return;
        }

        const admin = await User.create({
            username: process.env.ADMIN_USERNAME,
            email: process.env.ADMIN_EMAIL,
            password: process.env.ADMIN_PASSWORD,
            role: "ADMIN"
        });

        console.log("Admin created successfully:", admin.email);

    } catch (error) {
        console.error("Failed to create admin:", error);
    } finally {
        await mongoose.disconnect();
    }
};

await createAdmin();
