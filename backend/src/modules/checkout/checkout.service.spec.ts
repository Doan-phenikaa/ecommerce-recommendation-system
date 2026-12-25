import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { DataSource, Repository } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cart } from '../cart/entities/cart.entity.js';
import { Discount } from '../discount/entities/discount.entity.js';
import { DiscountStatus } from '../discount/enums/discount-status.enum.js';
import { DiscountTarget } from '../discount/enums/discount-target.enum.js';
import { DiscountType } from '../discount/enums/discount-type.enum.js';
import { CartItem } from '../cart/entities/cart-item.entity.js';
import { CategoryStatus } from '../category/enums/category-status.enum.js';
import type { Customer } from '../customer/entities/customer.entity.js';
import type { Inventory } from '../inventory/entities/inventory.entity.js';
import { OrderStatus } from '../order/enums/order-status.enum.js';
import type { Product } from '../product/entities/product.entity.js';
import { ProductStatus } from '../product/enums/product-status.enum.js';
import { ShopStatus } from '../shop/enums/shop-status.enum.js';
import type { ShippingConfigService } from '../shipping-config/shipping-config.service.js';
import { ConfirmCheckoutDto } from './dto/confirm-checkout.dto.js';
import { CheckoutService } from './checkout.service.js';

interface ShopWeight {
  shopId: string;
  weightInCents: bigint;
}

interface CheckoutMoneyHarness {
  calculateDiscountAmount(
    baseAmountInCents: bigint,
    discount: Pick<Discount, 'type' | 'value'>,
  ): bigint;
  allocateAmountByShop<T extends { shopId: string }>(
    shopGroups: T[],
    totalWeightInCents: bigint,
    amountInCents: bigint,
    getWeightInCents: (shopGroup: T) => bigint,
  ): Map<string, bigint>;
  validateDiscount(
    discount: Discount,
    cartSubtotalInCents: bigint,
    expectedTarget: DiscountTarget,
  ): void;
  validateSelectedCartItemIds(value: unknown): string[];
  ensureAllSelectedCartItemsWereLoaded(
    selectedCartItemIds: string[],
    cartItems: CartItem[],
  ): void;
}

describe('CheckoutService shipping and discount money rules', () => {
  const service = Object.create(
    CheckoutService.prototype,
  ) as CheckoutMoneyHarness;
  const subtotalInCents = 80_000_000n;
  const shippingFeeInCents = 3_000_000n;

  it('calculates no-discount, product-only, shipping-only and stacked totals', () => {
    const productDiscount = service.calculateDiscountAmount(
      subtotalInCents,
      { type: DiscountType.PERCENT, value: '10' },
    );
    const shippingDiscount = service.calculateDiscountAmount(
      shippingFeeInCents,
      { type: DiscountType.FIXED, value: '20000' },
    );

    expect(subtotalInCents + shippingFeeInCents).toBe(83_000_000n);
    expect(subtotalInCents - productDiscount + shippingFeeInCents).toBe(
      75_000_000n,
    );
    expect(subtotalInCents + shippingFeeInCents - shippingDiscount).toBe(
      81_000_000n,
    );
    expect(
      subtotalInCents -
        productDiscount +
        shippingFeeInCents -
        shippingDiscount,
    ).toBe(73_000_000n);
  });

  it('caps a shipping discount at the total shipping fee', () => {
    expect(
      service.calculateDiscountAmount(shippingFeeInCents, {
        type: DiscountType.FIXED,
        value: '100000',
      }),
    ).toBe(shippingFeeInCents);
  });

  it('allocates product discount exactly with the last-shop remainder', () => {
    const groups: ShopWeight[] = [
      { shopId: '1', weightInCents: 3_000_000n },
      { shopId: '2', weightInCents: 3_000_000n },
    ];
    const allocations = service.allocateAmountByShop(
      groups,
      6_000_000n,
      3_000_000n,
      (group) => group.weightInCents,
    );

    expect(allocations.get('1')).toBe(1_500_000n);
    expect(allocations.get('2')).toBe(1_500_000n);
    expect(
      Array.from(allocations.values()).reduce(
        (total, amount) => total + amount,
        0n,
      ),
    ).toBe(3_000_000n);
  });

  it('rejects a discount used in the wrong target field', () => {
    const discount = {
      target: DiscountTarget.SHIPPING,
      status: DiscountStatus.ACTIVE,
      startDate: new Date(Date.now() - 60_000),
      endDate: new Date(Date.now() + 60_000),
      usageLimit: null,
      usedCount: 0,
      minOrderAmount: '0.00',
    } as Discount;

    expect(() =>
      service.validateDiscount(
        discount,
        subtotalInCents,
        DiscountTarget.PRODUCT,
      ),
    ).toThrow('Product discount code must target PRODUCT');
  });

  it('accepts a unique list of positive CartItem IDs', () => {
    expect(service.validateSelectedCartItemIds(['1', '25'])).toEqual([
      '1',
      '25',
    ]);
  });

  it('rejects an empty, duplicate or malformed CartItem selection', () => {
    expect(() => service.validateSelectedCartItemIds([])).toThrow(
      'At least one selected cart item is required',
    );
    expect(() => service.validateSelectedCartItemIds(['4', '4'])).toThrow(
      'selectedCartItemIds must not contain duplicates',
    );
    expect(() => service.validateSelectedCartItemIds(['0'])).toThrow(
      'positive integer string',
    );
  });

  it('rejects selected IDs that were not loaded from the customer cart', () => {
    const loadedItems = [{ cartItemId: '10' }] as CartItem[];

    expect(() =>
      service.ensureAllSelectedCartItemsWereLoaded(
        ['10', '11'],
        loadedItems,
      ),
    ).toThrow('do not belong to this cart');
  });
});

function createQueryChain<T extends Record<string, unknown>>(terminal: T) {
  const chain = {
    setLock: vi.fn(),
    innerJoinAndSelect: vi.fn(),
    where: vi.fn(),
    andWhere: vi.fn(),
    orderBy: vi.fn(),
    delete: vi.fn(),
    from: vi.fn(),
    getOne: vi.fn(),
    getMany: vi.fn(),
    execute: vi.fn(),
    ...terminal,
  };

  for (const method of [
    'setLock',
    'innerJoinAndSelect',
    'where',
    'andWhere',
    'orderBy',
    'delete',
    'from',
  ] as const) {
    chain[method].mockReturnValue(chain);
  }

  return chain;
}

describe('CheckoutService confirmCheckout', () => {
  const customer = { customerId: '101', userId: '10' } as Customer;
  const cart = { cartId: '201', customerId: '101' } as Cart;
  const product = {
    productId: '301',
    shopId: '401',
    categoryId: '501',
    name: 'Mechanical Keyboard',
    imageUrl: null,
    price: '100000.00',
    originalPrice: null,
    status: ProductStatus.APPROVED,
    shop: { shopId: '401', status: ShopStatus.ACTIVE },
    category: { categoryId: '501', status: CategoryStatus.ACTIVE },
  } as Product;
  const cartItem = {
    cartItemId: '601',
    cartId: '201',
    productId: '301',
    quantity: 2,
    product,
  } as CartItem;
  const inventory = {
    inventoryId: '701',
    productId: '301',
    quantity: 10,
    reservedQuantity: 1,
  } as Inventory;

  const customerTransactionRepository = { findOneBy: vi.fn() };
  const cartTransactionRepository = { createQueryBuilder: vi.fn() };
  const cartItemTransactionRepository = { createQueryBuilder: vi.fn() };
  const inventoryTransactionRepository = {
    createQueryBuilder: vi.fn(),
    save: vi.fn(),
  };
  const orderGroupTransactionRepository = {
    create: vi.fn(),
    save: vi.fn(),
  };
  const orderTransactionRepository = {
    create: vi.fn(),
    save: vi.fn(),
  };
  const orderItemTransactionRepository = {
    create: vi.fn(),
    save: vi.fn(),
  };
  const manager = { getRepository: vi.fn() };
  const transaction = vi.fn();
  const lockConfig = vi.fn();
  let service: CheckoutService;

  beforeEach(() => {
    vi.resetAllMocks();
    inventory.quantity = 10;
    inventory.reservedQuantity = 1;
    customerTransactionRepository.findOneBy.mockResolvedValue(customer);

    cartTransactionRepository.createQueryBuilder.mockReturnValue(
      createQueryChain({ getOne: vi.fn().mockResolvedValue(cart) }),
    );
    cartItemTransactionRepository.createQueryBuilder
      .mockReturnValueOnce(
        createQueryChain({ getMany: vi.fn().mockResolvedValue([cartItem]) }),
      )
      .mockReturnValueOnce(
        createQueryChain({ execute: vi.fn().mockResolvedValue({ affected: 1 }) }),
      );
    inventoryTransactionRepository.createQueryBuilder.mockReturnValue(
      createQueryChain({ getMany: vi.fn().mockResolvedValue([inventory]) }),
    );
    inventoryTransactionRepository.save.mockImplementation(
      async (values) => values,
    );

    const createdAt = new Date('2026-10-27T09:00:00.000Z');
    orderGroupTransactionRepository.create.mockImplementation((value) => value);
    orderGroupTransactionRepository.save.mockImplementation(async (value) => ({
      ...value,
      orderGroupId: '801',
      createdAt,
    }));
    orderTransactionRepository.create.mockImplementation((value) => value);
    orderTransactionRepository.save.mockImplementation(async (value) => ({
      ...value,
      orderId: '901',
    }));
    orderItemTransactionRepository.create.mockImplementation((value) => value);
    orderItemTransactionRepository.save.mockImplementation(async (values) =>
      values.map((value, index) => ({
        ...value,
        orderItemId: String(1001 + index),
      })),
    );
    manager.getRepository.mockImplementation((entity) => {
      switch (entity.name) {
        case 'Customer':
          return customerTransactionRepository;
        case 'Cart':
          return cartTransactionRepository;
        case 'CartItem':
          return cartItemTransactionRepository;
        case 'Inventory':
          return inventoryTransactionRepository;
        case 'OrderGroup':
          return orderGroupTransactionRepository;
        case 'Order':
          return orderTransactionRepository;
        case 'OrderItem':
          return orderItemTransactionRepository;
        default:
          throw new Error(`Unexpected repository: ${entity.name}`);
      }
    });
    transaction.mockImplementation(async (callback) => callback(manager));
    lockConfig.mockResolvedValue({ defaultShippingFee: '30000.00' });

    service = new CheckoutService(
      {} as Repository<Customer>,
      {} as Repository<Cart>,
      {} as Repository<CartItem>,
      {} as Repository<Discount>,
      { transaction } as unknown as DataSource,
      { lockConfig } as unknown as ShippingConfigService,
    );
  });

  it('creates an order group, order and order items and reserves stock', async () => {
    await expect(
      service.confirmCheckout('10', {
        selectedCartItemIds: ['601'],
        shippingAddress: '  123 Market Street  ',
        shippingMethod: '  Standard  ',
      }),
    ).resolves.toEqual({
      orderGroupId: '801',
      subtotal: '200000.00',
      cartSubtotal: '200000.00',
      productDiscount: null,
      shippingDiscount: null,
      productDiscountAmount: '0.00',
      shippingFee: '30000.00',
      shippingDiscountAmount: '0.00',
      discount: null,
      discountAmount: '0.00',
      totalAmount: '230000.00',
      orders: [
        {
          orderId: '901',
          shopId: '401',
          subtotal: '200000.00',
          discountAmount: '0.00',
          totalAmount: '200000.00',
          shippingAddress: '123 Market Street',
          shippingMethod: 'Standard',
          status: OrderStatus.PENDING,
          items: [
            {
              orderItemId: '1001',
              productId: '301',
              productName: 'Mechanical Keyboard',
              quantity: 2,
              unitPrice: '100000.00',
              subtotal: '200000.00',
            },
          ],
        },
      ],
      createdAt: new Date('2026-10-27T09:00:00.000Z'),
    });

    expect(inventory.reservedQuantity).toBe(3);
    expect(inventoryTransactionRepository.save).toHaveBeenCalledWith([
      inventory,
    ]);
    expect(orderTransactionRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        orderGroupId: '801',
        status: OrderStatus.PENDING,
      }),
    );
  });

  it('rejects checkout when the authenticated user has no customer profile', async () => {
    customerTransactionRepository.findOneBy.mockResolvedValue(null);

    await expect(
      service.confirmCheckout('seller-user', {
        selectedCartItemIds: ['601'],
        shippingAddress: '123 Market Street',
      }),
    ).rejects.toThrow(new NotFoundException('Customer profile not found'));

    expect(orderGroupTransactionRepository.save).not.toHaveBeenCalled();
  });

  it('rejects checkout when stock is no longer sufficient', async () => {
    inventory.quantity = 2;
    inventory.reservedQuantity = 1;

    await expect(
      service.confirmCheckout('10', {
        selectedCartItemIds: ['601'],
        shippingAddress: '123 Market Street',
      }),
    ).rejects.toThrow(
      new BadRequestException(
        'Product 301 (Mechanical Keyboard) has insufficient stock; only 1 available',
      ),
    );

    expect(orderGroupTransactionRepository.save).not.toHaveBeenCalled();
  });

  it('rejects malformed checkout input through the existing DTO rules', async () => {
    const dto = plainToInstance(ConfirmCheckoutDto, {
      selectedCartItemIds: [],
      shippingAddress: '   ',
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['selectedCartItemIds', 'shippingAddress']),
    );
  });
});
