import "dotenv/config";

import { connectDB } from "./db/database.js";
import { User } from "./models/user.model.js";

const createAdmin = async () => {
    try {
        const username = process.env.ADMIN_USERNAME?.trim();
        const email = process.env.ADMIN_EMAIL?.trim();
        const password = process.env.ADMIN_PASSWORD;
        if (!username || !email || !password) {
            throw new Error('ADMIN_USERNAME, ADMIN_EMAIL and ADMIN_PASSWORD must be configured');
        }
        await connectDB();

        const existingAdmin = await User.findOne({
            role: "ADMIN",
            $or: [{username: username.toLowerCase()}, {email: email.toLowerCase()}]
        });

        if (existingAdmin) {
            console.log("Configured platform administrator already exists; no changes made.");
            return;
        }

        const admin = await User.create({
            username,
            email,
            password,
            role: "ADMIN"
        });

        console.log("Platform administrator initialized successfully.");

    } catch (error) {
        console.error("Failed to initialize platform administrator.", error);
        process.exitCode = 1;
    } finally {
        await (await import('mongoose')).default.disconnect().catch(() => undefined);
    }
};

await createAdmin();
