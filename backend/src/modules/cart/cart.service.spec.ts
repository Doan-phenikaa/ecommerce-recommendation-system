import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { DataSource, Repository } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Customer } from '../customer/entities/customer.entity.js';
import type { Product } from '../product/entities/product.entity.js';
import { ProductStatus } from '../product/enums/product-status.enum.js';
import { AddCartItemDto } from './dto/add-cart-item.dto.js';
import type { CartItem } from './entities/cart-item.entity.js';
import type { Cart } from './entities/cart.entity.js';
import { CartService } from './cart.service.js';

function createChain<T extends Record<string, unknown>>(terminal: T) {
  const chain = {
    insert: vi.fn(),
    into: vi.fn(),
    values: vi.fn(),
    orIgnore: vi.fn(),
    execute: vi.fn(),
    setLock: vi.fn(),
    where: vi.fn(),
    andWhere: vi.fn(),
    innerJoin: vi.fn(),
    innerJoinAndSelect: vi.fn(),
    getOne: vi.fn(),
    ...terminal,
  };

  for (const method of [
    'insert',
    'into',
    'values',
    'orIgnore',
    'setLock',
    'where',
    'andWhere',
    'innerJoin',
    'innerJoinAndSelect',
  ] as const) {
    chain[method].mockReturnValue(chain);
  }

  return chain;
}

describe('CartService addItem', () => {
  const customerRepository = { findOneBy: vi.fn() };
  const rootCartRepository = {};
  const rootCartItemRepository = {};
  const cartRepository = { createQueryBuilder: vi.fn() };
  const cartItemRepository = {
    findOneBy: vi.fn(),
    create: vi.fn(),
    save: vi.fn(),
  };
  const productRepository = { createQueryBuilder: vi.fn() };
  const manager = { getRepository: vi.fn() };
  const transaction = vi.fn();
  const recordBehavior = vi.fn();
  let service: CartService;

  const customer = { customerId: '21', userId: '11' } as Customer;
  const cart = { cartId: '31', customerId: '21' } as Cart;
  const product = {
    productId: '41',
    name: 'USB-C Hub',
    imageUrl: 'https://example.com/hub.jpg',
    price: '250000.00',
    status: ProductStatus.APPROVED,
    inventory: {
      productId: '41',
      quantity: 10,
      reservedQuantity: 2,
    },
  } as Product;

  beforeEach(() => {
    vi.clearAllMocks();
    customerRepository.findOneBy.mockResolvedValue(customer);

    const cartChain = createChain({
      execute: vi.fn().mockResolvedValue({}),
      getOne: vi.fn().mockResolvedValue(cart),
    });
    cartRepository.createQueryBuilder.mockReturnValue(cartChain);

    const productChain = createChain({
      getOne: vi.fn().mockResolvedValue(product),
    });
    productRepository.createQueryBuilder.mockReturnValue(productChain);

    cartItemRepository.findOneBy.mockResolvedValue(null);
    cartItemRepository.create.mockImplementation((value) => value);
    cartItemRepository.save.mockImplementation(async (value) => ({
      ...value,
      cartItemId: '51',
    }));
    manager.getRepository.mockImplementation((entity) => {
      if (entity.name === 'Cart') return cartRepository;
      if (entity.name === 'CartItem') return cartItemRepository;
      return productRepository;
    });
    transaction.mockImplementation(async (callback) => callback(manager));
    recordBehavior.mockResolvedValue(null);

    service = new CartService(
      customerRepository as unknown as Repository<Customer>,
      rootCartRepository as Repository<Cart>,
      rootCartItemRepository as Repository<CartItem>,
      { transaction } as unknown as DataSource,
      { recordBehavior } as never,
      { publishBehavior: vi.fn() } as never,
    );
  });

  it('creates the cart when needed and adds an available product', async () => {
    await expect(
      service.addItem('11', { productId: '41', quantity: 3 }),
    ).resolves.toEqual({
      productId: '41',
      name: 'USB-C Hub',
      imageUrl: 'https://example.com/hub.jpg',
      price: '250000.00',
      quantity: 3,
      availableQuantity: 8,
      subtotal: '750000.00',
    });

    expect(cartItemRepository.create).toHaveBeenCalledWith({
      cartId: '31',
      productId: '41',
      quantity: 3,
    });
    expect(cartItemRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: 3 }),
    );
  });

  it('adds to the quantity of an existing cart item', async () => {
    cartItemRepository.findOneBy.mockResolvedValue({
      cartItemId: '51',
      cartId: '31',
      productId: '41',
      quantity: 2,
    });

    const result = await service.addItem('11', {
      productId: '41',
      quantity: 3,
    });

    expect(result.quantity).toBe(5);
    expect(result.subtotal).toBe('1250000.00');
    expect(cartItemRepository.create).not.toHaveBeenCalled();
  });

  it('rejects access when no customer profile belongs to the user', async () => {
    customerRepository.findOneBy.mockResolvedValue(null);

    await expect(
      service.addItem('seller-user', { productId: '41', quantity: 1 }),
    ).rejects.toThrow(new NotFoundException('Customer profile not found'));

    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects an unavailable product and a quantity above available stock', async () => {
    const unavailableProductChain = createChain({
      getOne: vi.fn().mockResolvedValue(null),
    });
    productRepository.createQueryBuilder.mockReturnValueOnce(
      unavailableProductChain,
    );

    await expect(
      service.addItem('11', { productId: '999', quantity: 1 }),
    ).rejects.toThrow(new NotFoundException('Product not found'));

    await expect(
      service.addItem('11', { productId: '41', quantity: 9 }),
    ).rejects.toThrow(
      new BadRequestException('Only 8 product(s) are currently available'),
    );
  });

  it('rejects malformed cart input through the existing DTO rules', async () => {
    const dto = plainToInstance(AddCartItemDto, {
      productId: '0',
      quantity: 0,
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['productId', 'quantity']),
    );
  });
});
