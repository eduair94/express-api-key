import { Document, Schema } from "mongoose";
import type { UsageAccountingRecord } from '../usageAccounting';
/** Credits taken for a call that has not been settled yet (see reservations.ts). */
export interface OpenReservation {
    id: string;
    cost: number;
    /** The key's `requestCountStart` when they were taken. */
    windowStart?: Date;
    expiresAt: Date;
    /** It expired and its credits went back; `expiresAt` then says until when it is remembered. */
    returned?: boolean;
}
export interface IApiKey extends Document {
    /** The key, or `storedKey()` of it where the application stores no readable key (keyring.ts). */
    key: string;
    /** What may be shown of a key stored that way: "wapi_…9f2c". */
    keyShown?: string;
    role: string;
    createdAt: Date;
    daysValid: number;
    lastUsedAt?: Date;
    nextSlotAt?: Date;
    requestCountMonth: number;
    requestCountStart?: Date;
    usageAccounting?: UsageAccountingRecord;
    openReservations?: OpenReservation[];
    maxMonthlyUsage?: number | null;
    minIntervalSeconds?: number | null;
    expiresAt?: Date | null;
}
export declare const ApiKeySchema: Schema<IApiKey, import("mongoose").Model<IApiKey, any, any, any, any, any, IApiKey>, {}, {}, {}, {}, import("mongoose").DefaultSchemaOptions, IApiKey, Document<unknown, {}, IApiKey, {
    id: string;
}, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
    _id: import("mongoose").Types.ObjectId;
}> & {
    __v: number;
}, "id"> & import("mongoose").HydratedDocumentOverrides<{
    id: string;
}>, {
    _id?: import("mongoose").SchemaDefinitionProperty<import("mongoose").Types.ObjectId, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    key?: import("mongoose").SchemaDefinitionProperty<string, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    keyShown?: import("mongoose").SchemaDefinitionProperty<string | undefined, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    role?: import("mongoose").SchemaDefinitionProperty<string, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    createdAt?: import("mongoose").SchemaDefinitionProperty<Date, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    daysValid?: import("mongoose").SchemaDefinitionProperty<number, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    lastUsedAt?: import("mongoose").SchemaDefinitionProperty<Date | undefined, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    nextSlotAt?: import("mongoose").SchemaDefinitionProperty<Date | undefined, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    requestCountMonth?: import("mongoose").SchemaDefinitionProperty<number, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    requestCountStart?: import("mongoose").SchemaDefinitionProperty<Date | undefined, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    usageAccounting?: import("mongoose").SchemaDefinitionProperty<UsageAccountingRecord | undefined, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    openReservations?: import("mongoose").SchemaDefinitionProperty<OpenReservation[] | undefined, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    maxMonthlyUsage?: import("mongoose").SchemaDefinitionProperty<number | null | undefined, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    minIntervalSeconds?: import("mongoose").SchemaDefinitionProperty<number | null | undefined, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
    expiresAt?: import("mongoose").SchemaDefinitionProperty<Date | null | undefined, IApiKey, Document<unknown, {}, IApiKey, {
        id: string;
    }, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey & Required<{
        _id: import("mongoose").Types.ObjectId;
    }> & {
        __v: number;
    }, "id"> & import("mongoose").HydratedDocumentOverrides<{
        id: string;
    }>> | undefined;
}, IApiKey>;
export declare const ApiKeyModel: import("mongoose").Model<IApiKey, {}, {}, {}, Document<unknown, {}, IApiKey, {}, import("mongoose").DefaultSchemaOptions> & IApiKey & Required<{
    _id: import("mongoose").Types.ObjectId;
}> & {
    __v: number;
} & {
    id: string;
}, any, IApiKey>;
