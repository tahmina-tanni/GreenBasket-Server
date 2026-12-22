import { Request, Response } from "express";
import { requireUser } from "../../middlewares/auth";
import type { IdParam } from "../../utils/query";
import { sendResponse } from "../../utils/sendResponse";
import { getPublicStore } from "../store/store.service";
import * as productService from "./product.service";
import type {
  CreateProductInput,
  HighlightQuery,
  ProductListQuery,
  UpdateProductInput,
} from "./product.validation";

const params = (req: Request) => req.validated?.params as IdParam;
const listQuery = (req: Request) => req.validated?.query as ProductListQuery;

// ---------------------------------------------------------------- public

export const listProducts = async (req: Request, res: Response) => {
  const { products, meta } = await productService.listPublicProducts(listQuery(req));
  sendResponse(res, { message: "Products retrieved successfully", data: { products }, meta });
};

export const listStoreProducts = async (req: Request, res: Response) => {
  const { id } = params(req);
  const store = await getPublicStore(id); // 404 when the store is missing or inactive
  const { products, meta } = await productService.listPublicStoreProducts(id, listQuery(req));
  sendResponse(res, {
    message: "Store products retrieved successfully",
    data: { store, products },
    meta,
  });
};

export const listFeaturedProducts = async (req: Request, res: Response) => {
  const products = await productService.listFeaturedProducts(
    req.validated?.query as HighlightQuery,
  );
  sendResponse(res, { message: "Featured products retrieved successfully", data: { products } });
};

export const listOfferProducts = async (req: Request, res: Response) => {
  const products = await productService.listOfferProducts(req.validated?.query as HighlightQuery);
  sendResponse(res, { message: "Special offers retrieved successfully", data: { products } });
};

export const getProduct = async (req: Request, res: Response) => {
  const product = await productService.getPublicProduct(params(req).id);
  sendResponse(res, { message: "Product retrieved successfully", data: { product } });
};

// ---------------------------------------------------------------- admin

export const adminListProducts = async (req: Request, res: Response) => {
  const { products, meta } = await productService.listProductsForAdmin(listQuery(req));
  sendResponse(res, { message: "Products retrieved successfully", data: { products }, meta });
};

// ---------------------------------------------------------------- manager (own store only)

export const listMyProducts = async (req: Request, res: Response) => {
  const { products, meta } = await productService.listManagerProducts(
    requireUser(req).id,
    listQuery(req),
  );
  sendResponse(res, { message: "Products retrieved successfully", data: { products }, meta });
};

export const getMyProduct = async (req: Request, res: Response) => {
  const product = await productService.getManagerProduct(requireUser(req).id, params(req).id);
  sendResponse(res, { message: "Product retrieved successfully", data: { product } });
};

export const createProduct = async (req: Request, res: Response) => {
  const product = await productService.createProduct(
    requireUser(req).id,
    req.body as CreateProductInput,
  );
  sendResponse(res, {
    statusCode: 201,
    message: "Product created successfully",
    data: { product },
  });
};

export const updateProduct = async (req: Request, res: Response) => {
  const product = await productService.updateProduct(
    requireUser(req).id,
    params(req).id,
    req.body as UpdateProductInput,
  );
  sendResponse(res, { message: "Product updated successfully", data: { product } });
};

export const deleteProduct = async (req: Request, res: Response) => {
  const { id } = params(req);
  await productService.deleteProduct(requireUser(req).id, id);
  sendResponse(res, { message: "Product deleted successfully", data: { id } });
};
