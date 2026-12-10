// Runs once when the Next.js server starts, before it handles requests — the equivalent of the
// Express index.ts, which connected to MongoDB before listening and exited if that failed.
export async function register() {
    if (process.env.NEXT_RUNTIME === "nodejs") {
        const { connectOnStartup } = await import("./server/db/startup.ts");
        await connectOnStartup();
    }
}
