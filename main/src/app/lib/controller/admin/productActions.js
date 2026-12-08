'use server';

import { serializePrisma } from '@/app/helpers/serializePrisma';
import { TryCatch } from '@/app/helpers/TryCatch';
import { prisma } from '@/app/lib/prisma';
import {newProductFormSchema} from '@/app/lib/validation/product.schema';
import { updateProductService } from '@/app/lib/services/server-actions/UpdateProd';
import { duplicateproductService } from '@/app/lib/services/server-actions/duplicateProduct';
import { deleteProductImagesService } from '@/app/lib/services/server-actions/deleteImages';
import { resError, resSuccess } from '@/app/helpers/resObj';
import { createNewProductService } from '@/app/lib/services/server-actions/createNewProd';
import { requireAdmin } from '@/app/helpers/auth';


export async function createNewProduct(data) {
  return await TryCatch( async () => {
    const parsedData = newProductFormSchema.safeParse(data);
    if (!parsedData.success) {
      return resError(parsedData?.error  || "Something went wrong");
    }

    const result = await createNewProductService(parsedData.data);
    if(!result.success) {
      return resError(result.message);
    }
    return resSuccess(serializePrisma(result.data));
  }, requireAdmin);
}

export async function createNewProductImages(productId, image) {
  return await TryCatch( async () => {
  if(!productId) return resError("Product Id is missing");
  
    const imageResult = await prisma.productImages.create({
      data: {
        publicId: image.uploadData.publicId,
        url: image.uploadData.url,
        displayOrder: image.displayOrder,
        productId,

      }   
    });
    return resSuccess(imageResult);
  }, requireAdmin);
}

export async function deleteProductImages({ id} ) {
  return await TryCatch( async () => {
    if(!id) return resError("Image id is missing");

    const result = await deleteProductImagesService({id});
    return resSuccess(result);
  }, requireAdmin);
}

export const updateProduct = async(id, data) => {
  return await TryCatch( async () => {
    if(!id) return resError("Product Id is missing");
    const parsedData = newProductFormSchema.safeParse(data);
    if (!parsedData.success) {
      return resError(parsedData?.error  || "Something went wrong");
    }
    const result = await updateProductService(id, parsedData.data);

    return resSuccess(serializePrisma(result));

  }, requireAdmin);
}

export const deleteProductAction = async(id) => { 
  return await TryCatch( async () => {
    if(!id) return resError("Product Id is missing");

    const product = await prisma.product.update({
      where: {
        id: id
      }, 
      data: {
        deletedAt: new Date()
      }
    });
    return resSuccess(true);
  }, requireAdmin);
}

export const revertDeleteProductAction = async(id) => {
  if(!id) return resError("Product Id is missing");
  return await TryCatch( async () => {
    const product = await prisma.product.update({
      where: {
        id: id
      }, 
      data: {
        deletedAt: null
      }
    });
    return resSuccess(true);
  }, requireAdmin);
}

export const duplicateProductAction = async(id) => {
  return await TryCatch( async () => {
  if(!id) return resError("Product Id is missing");
  
    const result = await duplicateproductService(id);
    if(!result.success) {
      return resError(result.message);
    }

    return resSuccess(serializePrisma(result.data));
  }, requireAdmin);
};
