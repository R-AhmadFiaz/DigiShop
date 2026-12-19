import mongoose from "mongoose";
import { DB_NAME } from "../constant.js";

export const connectDB = async () => {
    try {
        const configuredUri = process.env.MONGO_DB_URI;
        if (!configuredUri) throw new Error('MONGO_DB_URI is required');
        const uri = new URL(configuredUri);
        if (uri.protocol !== 'mongodb:' && uri.protocol !== 'mongodb+srv:') {
            throw new Error('MONGO_DB_URI must use mongodb:// or mongodb+srv://');
        }
        const configuredDatabase = process.env.MONGO_DB_NAME?.trim() || DB_NAME;
        if (!uri.pathname || uri.pathname === '/') uri.pathname = `/${encodeURIComponent(configuredDatabase)}`;
        await mongoose.connect(uri.toString());
    } catch (error) {
        if(process.env.DIGISHOP_MODE==='standalone')console.error('database cannot be connected in standalone mode');
        else console.error('database cannot be connected', error);
        throw error;
    }
};
