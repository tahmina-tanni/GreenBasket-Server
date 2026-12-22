import { Request, Response } from "express";
import type { IdParam } from "../../utils/query";
import { sendResponse } from "../../utils/sendResponse";
import * as categoryService from "./category.service";
import type {
  AdminListCategoriesQuery,
  CreateCategoryInput,
  UpdateCategoryInput,
} from "./category.validation";

const params = (req: Request) => req.validated?.params as IdParam;

export const listCategories = async (_req: Request, res: Response) => {
  const categories = await categoryService.listPublicCategories();
  sendResponse(res, { message: "Categories retrieved successfully", data: { categories } });
};

export const getCategory = async (req: Request, res: Response) => {
  const { idOrSlug } = req.validated?.params as { idOrSlug: string };
  const category = await categoryService.getPublicCategory(idOrSlug);
  sendResponse(res, { message: "Category retrieved successfully", data: { category } });
};

export const adminListCategories = async (req: Request, res: Response) => {
  const { categories, meta } = await categoryService.listCategoriesForAdmin(
    req.validated?.query as AdminListCategoriesQuery,
  );
  sendResponse(res, { message: "Categories retrieved successfully", data: { categories }, meta });
};

export const adminGetCategory = async (req: Request, res: Response) => {
  const category = await categoryService.getCategoryForAdmin(params(req).id);
  sendResponse(res, { message: "Category retrieved successfully", data: { category } });
};

export const createCategory = async (req: Request, res: Response) => {
  const category = await categoryService.createCategory(req.body as CreateCategoryInput);
  sendResponse(res, {
    statusCode: 201,
    message: "Category created successfully",
    data: { category },
  });
};

export const updateCategory = async (req: Request, res: Response) => {
  const category = await categoryService.updateCategory(
    params(req).id,
    req.body as UpdateCategoryInput,
  );
  sendResponse(res, { message: "Category updated successfully", data: { category } });
};

export const deleteCategory = async (req: Request, res: Response) => {
  const { id } = params(req);
  await categoryService.deleteCategory(id);
  sendResponse(res, { message: "Category deleted successfully", data: { id } });
};
