/** Default wiring of the storage adapter: Appwrite SDK client + session JWT, build-time env. */
import { ID } from "appwrite";
import { account, storage } from "@/lib/appwrite";
import {
  getFileView as adapterGetFileView,
  resolveBackend,
  uploadFile as adapterUploadFile,
  awsFileReference,
  type StorageBackend,
  type StorageDeps,
  type StorageEnv,
  type UploadResult,
} from "@/lib/storage-adapter";

const env: StorageEnv = {
  VITE_STORAGE_BACKEND: import.meta.env.VITE_STORAGE_BACKEND,
  VITE_STORAGE_BACKEND_OVERRIDES: import.meta.env.VITE_STORAGE_BACKEND_OVERRIDES,
  VITE_STORAGE_API_ENDPOINT: import.meta.env.VITE_STORAGE_API_ENDPOINT,
};

const deps: StorageDeps = {
  env,
  appwrite: storage as unknown as StorageDeps["appwrite"],
  newId: () => ID.unique(),
  getToken: async () => (await account.createJWT()).jwt,
};

export const storageBackendFor = (bucketId: string): StorageBackend => resolveBackend(env, bucketId);
export const uploadFile = (bucketId: string, file: File, permissions?: string[]): Promise<UploadResult> =>
  adapterUploadFile(deps, bucketId, file, permissions);
export const getFileView = (bucketId: string, fileId: string): Promise<unknown> => adapterGetFileView(deps, bucketId, fileId);
export const awsReference = (bucketId: string, fileId: string): string => awsFileReference(env, bucketId, fileId);
