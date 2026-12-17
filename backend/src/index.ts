import 'dotenv/config';
import { app } from './app.js';
import { connectDB } from './db/database.js';
import { error } from 'node:console';



const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || '0.0.0.0';

connectDB()
.then(() => {

    const server = app.listen(port, host, () => {
        console.log(`Server is listening on ${host}:${port}`);

    })

    server.on('error', (error) => {
        console.log(`Server is getting error: ${error}`);

    })


}).catch((error) => {

    console.log(`Somthing is wrong in database: ${error}`);

})


