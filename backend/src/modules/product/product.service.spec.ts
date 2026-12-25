import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { DataSource, Repository } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Category } from '../category/entities/category.entity.js';
import { CategoryStatus } from '../category/enums/category-status.enum.js';
import type { Seller } from '../seller/entities/seller.entity.js';
import type { Shop } from '../shop/entities/shop.entity.js';
import { ShopStatus } from '../shop/enums/shop-status.enum.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import type { Product } from './entities/product.entity.js';
import { ProductStatus } from './enums/product-status.enum.js';
import { ProductService } from './product.service.js';

describe('ProductService createProduct', () => {
  const sellerRepository = { findOneBy: vi.fn() };
  const shopRepository = { findOneBy: vi.fn() };
  const categoryRepository = { findOneBy: vi.fn() };
  const productRepository = { createQueryBuilder: vi.fn() };
  const productTransactionRepository = {
    create: vi.fn(),
    save: vi.fn(),
  };
  const inventoryTransactionRepository = {
    create: vi.fn(),
    save: vi.fn(),
  };
  const manager = { getRepository: vi.fn() };
  const transaction = vi.fn();
  let service: ProductService;

  const seller = { sellerId: '20', userId: '10' } as Seller;
  const shop = {
    shopId: '30',
    sellerId: '20',
    status: ShopStatus.ACTIVE,
  } as Shop;
  const category = {
    categoryId: '40',
    status: CategoryStatus.ACTIVE,
  } as Category;

  beforeEach(() => {
    vi.clearAllMocks();
    sellerRepository.findOneBy.mockResolvedValue(seller);
    shopRepository.findOneBy.mockResolvedValue(shop);
    categoryRepository.findOneBy.mockResolvedValue(category);
    productTransactionRepository.create.mockImplementation((value) => value);
    inventoryTransactionRepository.create.mockImplementation((value) => value);
    manager.getRepository.mockImplementation((entity) =>
      entity.name === 'Product'
        ? productTransactionRepository
        : inventoryTransactionRepository,
    );
    transaction.mockImplementation(async (callback) => callback(manager));

    service = new ProductService(
      sellerRepository as unknown as Repository<Seller>,
      shopRepository as unknown as Repository<Shop>,
      categoryRepository as unknown as Repository<Category>,
      productRepository as unknown as Repository<Product>,
      { transaction } as unknown as DataSource,
    );
  });

  it('creates a pending product and its initial inventory atomically', async () => {
    const createdAt = new Date('2026-10-27T08:00:00.000Z');
    const updatedAt = new Date('2026-10-27T08:00:00.000Z');
    productTransactionRepository.save.mockImplementation(async (value) => ({
      ...value,
      productId: '50',
      createdAt,
      updatedAt,
    }));
    inventoryTransactionRepository.save.mockImplementation(
      async (value) => ({
        ...value,
        inventoryId: '60',
        updatedAt,
      }),
    );

    await expect(
      service.createProduct('10', {
        categoryId: '40',
        name: '  Wireless Keyboard  ',
        description: '  Compact mechanical keyboard  ',
        price: '850000.00',
        originalPrice: '990000.00',
        imageUrl: '  https://example.com/keyboard.jpg  ',
        quantity: 12,
      }),
    ).resolves.toEqual({
      productId: '50',
      shopId: '30',
      categoryId: '40',
      name: 'Wireless Keyboard',
      description: 'Compact mechanical keyboard',
      price: '850000.00',
      originalPrice: '990000.00',
      imageUrl: 'https://example.com/keyboard.jpg',
      status: ProductStatus.PENDING,
      rejectionReason: null,
      approvedAt: null,
      inventory: { quantity: 12, reservedQuantity: 0 },
      createdAt,
      updatedAt,
    });

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(productTransactionRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        shopId: '30',
        categoryId: '40',
        status: ProductStatus.PENDING,
      }),
    );
    expect(inventoryTransactionRepository.create).toHaveBeenCalledWith({
      productId: '50',
      quantity: 12,
      reservedQuantity: 0,
    });
  });

  it('rejects a user without a seller profile before starting a transaction', async () => {
    sellerRepository.findOneBy.mockResolvedValue(null);

    await expect(
      service.createProduct('not-a-seller', {
        categoryId: '40',
        name: 'Product',
        price: '100.00',
        quantity: 1,
      }),
    ).rejects.toThrow(new NotFoundException('Seller profile not found'));

    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects product creation when the seller shop is not active', async () => {
    shopRepository.findOneBy.mockResolvedValue({
      ...shop,
      status: ShopStatus.PENDING,
    });

    await expect(
      service.createProduct('10', {
        categoryId: '40',
        name: 'Product',
        price: '100.00',
        quantity: 1,
      }),
    ).rejects.toThrow(
      new ForbiddenException('Shop must be active to manage products'),
    );

    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects an inactive category and an invalid original price', async () => {
    categoryRepository.findOneBy.mockResolvedValueOnce({
      ...category,
      status: CategoryStatus.INACTIVE,
    });

    await expect(
      service.createProduct('10', {
        categoryId: '40',
        name: 'Product',
        price: '100.00',
        quantity: 1,
      }),
    ).rejects.toThrow(new ConflictException('Category is not active'));

    categoryRepository.findOneBy.mockResolvedValueOnce(category);

    await expect(
      service.createProduct('10', {
        categoryId: '40',
        name: 'Product',
        price: '100.00',
        originalPrice: '100.00',
        quantity: 1,
      }),
    ).rejects.toThrow(
      new BadRequestException('originalPrice must be greater than price'),
    );

    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects malformed product input through the existing DTO rules', async () => {
    const dto = plainToInstance(CreateProductDto, {
      categoryId: '0',
      name: '   ',
      price: '-10',
      quantity: -1,
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['categoryId', 'name', 'price', 'quantity']),
    );
  });
});
