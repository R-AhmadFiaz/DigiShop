import {Schema, model, type Types} from 'mongoose';

interface IStandaloneSetup {
    _id: string;
    ownerId: Types.ObjectId;
    createdAt: Date;
}

const standaloneSetupSchema = new Schema<IStandaloneSetup>({
    _id: {type:String, required:true},
    ownerId: {type:Schema.Types.ObjectId, required:true, ref:'User'},
    createdAt: {type:Date, required:true, default:Date.now}
}, {versionKey:false, collection:'standalone_setups'});

export const StandaloneSetup = model<IStandaloneSetup>('StandaloneSetup', standaloneSetupSchema);
