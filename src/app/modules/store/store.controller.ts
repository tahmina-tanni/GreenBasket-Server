import { Request, Response } from "express";
import { requireUser } from "../../middlewares/auth";
import type { IdParam } from "../../utils/query";
import { sendResponse } from "../../utils/sendResponse";
import * as storeService from "./store.service";
import type {
  CreateStoreInput,
  ListStoresQuery,
  ManagerUpdateStoreInput,
  UpdateStoreInput,
} from "./store.validation";

const params = (req: Request) => req.validated?.params as IdParam;
const query = (req: Request) => req.validated?.query as ListStoresQuery;

// ---------------------------------------------------------------- public

export const listStores = async (req: Request, res: Response) => {
  const { stores, meta } = await storeService.listPublicStores(query(req));
  sendResponse(res, { message: "Stores retrieved successfully", data: { stores }, meta });
};

export const getStore = async (req: Request, res: Response) => {
  const store = await storeService.getPublicStore(params(req).id);
  sendResponse(res, { message: "Store retrieved successfully", data: { store } });
};

// ---------------------------------------------------------------- admin

export const createStore = async (req: Request, res: Response) => {
  const store = await storeService.createStore(req.body as CreateStoreInput);
  sendResponse(res, { statusCode: 201, message: "Store created successfully", data: { store } });
};

export const adminListStores = async (req: Request, res: Response) => {
  const { stores, meta } = await storeService.listStoresForAdmin(query(req));
  sendResponse(res, { message: "Stores retrieved successfully", data: { stores }, meta });
};

export const adminGetStore = async (req: Request, res: Response) => {
  const store = await storeService.getStoreForAdmin(params(req).id);
  sendResponse(res, { message: "Store retrieved successfully", data: { store } });
};

export const adminUpdateStore = async (req: Request, res: Response) => {
  const store = await storeService.updateStore(params(req).id, req.body as UpdateStoreInput);
  sendResponse(res, { message: "Store updated successfully", data: { store } });
};

export const listAssignableManagers = async (_req: Request, res: Response) => {
  const managers = await storeService.listAssignableManagers();
  sendResponse(res, { message: "Store managers retrieved successfully", data: { managers } });
};

// ---------------------------------------------------------------- manager

export const getMyStore = async (req: Request, res: Response) => {
  const store = await storeService.getOwnStore(requireUser(req).id);
  sendResponse(res, { message: "Store retrieved successfully", data: { store } });
};

export const updateMyStore = async (req: Request, res: Response) => {
  const store = await storeService.updateOwnStore(
    requireUser(req).id,
    req.body as ManagerUpdateStoreInput,
  );
  sendResponse(res, { message: "Store updated successfully", data: { store } });
};
