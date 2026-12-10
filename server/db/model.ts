import mongoose from "mongoose";

/**
 * mongoose.model(), returning the already registered model when one exists.
 * Next.js can evaluate a model file more than once in one server process (the startup hook and
 * the API routes are compiled separately); the first registration is reused, so every copy uses
 * the same model. Same signature and types as mongoose.model.
 */
export const model = ((name: string, ...rest: unknown[]) =>
    mongoose.models[name] ?? (mongoose.model as (...args: unknown[]) => unknown)(name, ...rest)) as typeof mongoose.model;
