import "../models/index.ts";
import { connectDB } from "./database.ts";

/**
 * The Express index.ts startup. Every model is registered first, so Mongoose creates collections
 * and indexes on connect — before any request — as it did when Express loaded every controller.
 * Then the database is connected before serving; the process exits if it is unreachable.
 */
export async function connectOnStartup() {
    try {
        await connectDB();
    } catch (error) {
        console.log(`Somthing is wrong in database: ${error}`);
        process.exit(1);
    }
}
