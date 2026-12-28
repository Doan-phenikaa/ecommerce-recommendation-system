import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { Customer } from '../customer/entities/customer.entity.js';
import { Inventory } from '../inventory/entities/inventory.entity.js';
import { Payment } from '../payment/entities/payment.entity.js';
import { PaymentMethod } from '../payment/enums/payment-method.enum.js';
import { PaymentStatus } from '../payment/enums/payment-status.enum.js';
import { Seller } from '../seller/entities/seller.entity.js';
import { Shop } from '../shop/entities/shop.entity.js';
import { BehaviorType } from '../user-behavior/enums/behavior-type.enum.js';
import { OrderGroup } from './entities/order-group.entity.js';
import { OrderItem } from './entities/order-item.entity.js';
import { Order } from './entities/order.entity.js';
import { OrderStatus } from './enums/order-status.enum.js';
import { OrderService } from './order.service.js';

function createFixture(status = OrderStatus.SHIPPING) {
  let state = {
    order: {
      orderId: '501',
      orderGroupId: '601',
      shopId: '31',
      status,
      updatedAt: new Date('2026-10-20T08:00:00Z'),
    },
    group: {
      orderGroupId: '601',
      customerId: '41',
      totalAmount: '400.00',
      shippingFee: '0.00',
      shippingDiscountAmount: '0.00',
    },
    payment: {
      paymentMethod: PaymentMethod.COD,
      status: PaymentStatus.PENDING,
      amount: '400.00',
      paidAt: null as Date | null,
    },
    // Separate rows for the same product must be summed before finalization.
    items: [
      { orderItemId: '1', productId: '701', quantity: 2, unitPrice: '100.00' },
      { orderItemId: '2', productId: '701', quantity: 1, unitPrice: '100.00' },
      { orderItemId: '3', productId: '702', quantity: 1, unitPrice: '100.00' },
    ],
    inventories: [
      { productId: '701', quantity: 10, reservedQuantity: 5 },
      { productId: '702', quantity: 4, reservedQuantity: 2 },
    ],
  };
  const log: string[] = [];
  const builders: { alias: string; query: ReturnType<typeof queryBuilder> }[] =
    [];
  const inventorySave = vi.fn(async (rows: unknown) => rows);
  const orderSave = vi.fn(async (row: unknown) => row);
  const paymentSave = vi.fn(async (row: unknown) => row);
  const groupSave = vi.fn(async (row: unknown) => row);

  function queryBuilder(alias: string, draft: typeof state) {
    const query = {
      innerJoin: vi.fn().mockReturnThis(),
      setLock: vi.fn((mode: string) => {
        log.push(`lock:${alias}:${mode}`);
        return query;
      }),
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      addSelect: vi.fn().mockReturnThis(),
      getOne: vi.fn(async () => {
        if (alias === 'order') return draft.order;
        if (alias === 'orderGroup') return draft.group;
        if (alias === 'payment') return draft.payment;
        throw new Error(`Unexpected query alias: ${alias}`);
      }),
      getMany: vi.fn(async () => draft.inventories),
      getRawOne: vi.fn(async () => ({
        productTotal: '0.00',
        activeOrderCount: 0,
      })),
    };
    builders.push({ alias, query });
    return query;
  }

  // In-memory transaction simulation: serialize callbacks and commit a private
  // copy only on success. This does NOT exercise PostgreSQL locks or rollback.
  let tail: Promise<void> = Promise.resolve();
  const transaction = vi.fn(
    async (callback: (manager: EntityManager) => Promise<unknown>) => {
      const previous = tail;
      let release!: () => void;
      tail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      const draft = structuredClone(state);
      const repositories = new Map<unknown, unknown>([
        [Customer, { findOneBy: vi.fn(async () => ({ customerId: '41' })) }],
        [Seller, { findOneBy: vi.fn(async () => ({ sellerId: '21' })) }],
        [Shop, { findOneBy: vi.fn(async () => ({ shopId: '31' })) }],
        [
          Order,
          {
            createQueryBuilder: (alias: string) => queryBuilder(alias, draft),
            save: orderSave,
            find: vi.fn(async () => [draft.order]),
          },
        ],
        [OrderItem, { find: vi.fn(async () => draft.items) }],
        [
          Inventory,
          {
            createQueryBuilder: (alias: string) => queryBuilder(alias, draft),
            save: inventorySave,
          },
        ],
        [
          OrderGroup,
          {
            createQueryBuilder: (alias: string) => queryBuilder(alias, draft),
            save: groupSave,
          },
        ],
        [
          Payment,
          {
            createQueryBuilder: (alias: string) => queryBuilder(alias, draft),
            save: paymentSave,
          },
        ],
      ]);
      const manager = {
        getRepository: (entity: unknown) => {
          if (!repositories.has(entity))
            throw new Error('Unexpected repository');
          return repositories.get(entity);
        },
      } as unknown as EntityManager;
      try {
        const result = await callback(manager);
        state = draft;
        log.push('commit');
        return result;
      } catch (error) {
        log.push('rollback');
        throw error;
      } finally {
        release();
      }
    },
  );
  const recordBehavior = vi.fn(
    async (
      customerId: string,
      productId: string,
      behaviorType: BehaviorType,
    ) => {
      expect(state.order.status).toBe(OrderStatus.COMPLETED);
      expect(log).toContain('commit');
      return { customerId, productId, behaviorType };
    },
  );
  const publishBehavior = vi.fn().mockResolvedValue(undefined);
  const service = new OrderService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { transaction } as never,
    { recordBehavior } as never,
    { publishBehavior } as never,
  );
  return {
    service,
    get state() {
      return state;
    },
    log,
    builders,
    transaction,
    inventorySave,
    orderSave,
    paymentSave,
    recordBehavior,
    publishBehavior,
  };
}

describe('OrderService inventory finalization (mock transactions)', () => {
  it('deducts summed quantities, releases only this order reservation and completes COD before publishing', async () => {
    const f = createFixture();
    const availableBefore = f.state.inventories.map(
      (i) => i.quantity - i.reservedQuantity,
    );

    await expect(
      f.service.confirmOrderReceived('11', '501'),
    ).resolves.toMatchObject({
      orderId: '501',
      status: OrderStatus.COMPLETED,
    });

    expect(f.state.inventories).toEqual([
      { productId: '701', quantity: 7, reservedQuantity: 2 },
      { productId: '702', quantity: 3, reservedQuantity: 1 },
    ]);
    expect(
      f.state.inventories.map((i) => i.quantity - i.reservedQuantity),
    ).toEqual(availableBefore);
    expect(f.inventorySave).toHaveBeenCalledTimes(1);
    expect(f.state.payment.status).toBe(PaymentStatus.PAID);
    expect(f.state.payment.paidAt).toBeInstanceOf(Date);
    expect(f.recordBehavior).toHaveBeenCalledTimes(3);
    expect(f.recordBehavior).toHaveBeenNthCalledWith(
      1,
      '41',
      '701',
      BehaviorType.PURCHASE,
    );
    expect(f.publishBehavior).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ productId: '701' }),
      { quantity: 2, unitPrice: '100.00' },
    );
    expect(f.log.slice(0, 4)).toEqual([
      'lock:order:pessimistic_write',
      'lock:orderGroup:pessimistic_write',
      'lock:payment:pessimistic_write',
      'lock:inventory:pessimistic_write',
    ]);
    const inventoryQuery = f.builders.find(
      (b) => b.alias === 'inventory',
    )!.query;
    expect(inventoryQuery.where).toHaveBeenCalledWith(
      'inventory.productId IN (:...productIds)',
      { productIds: ['701', '702'] },
    );
    expect(inventoryQuery.orderBy).toHaveBeenCalledWith(
      'inventory.productId',
      'ASC',
    );
  });

  it('allows stock to reach zero without a negative quantity or reservation', async () => {
    const f = createFixture();
    f.state.inventories[0]!.quantity = 3;
    f.state.inventories[0]!.reservedQuantity = 3;
    await f.service.confirmOrderReceived('11', '501');
    expect(f.state.inventories[0]).toEqual({
      productId: '701',
      quantity: 0,
      reservedQuantity: 0,
    });
  });

  it('rejects repeated completion without another deduction or purchase event', async () => {
    const f = createFixture();
    await f.service.confirmOrderReceived('11', '501');
    const completed = structuredClone(f.state);
    await expect(
      f.service.confirmOrderReceived('11', '501'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.state).toEqual(completed);
    expect(f.inventorySave).toHaveBeenCalledTimes(1);
    expect(f.recordBehavior).toHaveBeenCalledTimes(3);
  });

  it('deducts once for overlapping requests under simulated transaction serialization', async () => {
    const f = createFixture();
    const results = await Promise.allSettled([
      f.service.confirmOrderReceived('11', '501'),
      f.service.confirmOrderReceived('11', '501'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(rejected).toMatchObject({ reason: expect.any(ConflictException) });
    expect(f.inventorySave).toHaveBeenCalledTimes(1);
    expect(f.state.inventories[0]).toMatchObject({
      quantity: 7,
      reservedQuantity: 2,
    });
    expect(f.recordBehavior).toHaveBeenCalledTimes(3);
    const orderQueries = f.builders.filter((b) => b.alias === 'order');
    expect(orderQueries).toHaveLength(2);
    for (const { query } of orderQueries) {
      expect(query.setLock).toHaveBeenCalledWith('pessimistic_write');
    }
  });

  it.each(['reservation', 'stock', 'missing inventory', 'missing items'])(
    'rejects invalid %s and does not commit status, stock, payment or events',
    async (invalid) => {
      const f = createFixture();
      // Fail on the second item after the first inventory was mutated locally.
      if (invalid === 'reservation')
        f.state.inventories[1]!.reservedQuantity = 0;
      if (invalid === 'stock') f.state.inventories[1]!.quantity = 0;
      if (invalid === 'missing inventory') f.state.inventories.pop();
      if (invalid === 'missing items') f.state.items = [];
      const before = structuredClone(f.state);
      await expect(
        f.service.confirmOrderReceived('11', '501'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(f.state).toEqual(before);
      expect(f.log).toContain('rollback');
      expect(f.inventorySave).not.toHaveBeenCalled();
      expect(f.paymentSave).not.toHaveBeenCalled();
      expect(f.recordBehavior).not.toHaveBeenCalled();
      expect(f.publishBehavior).not.toHaveBeenCalled();
    },
  );

  it.each(['inventory save', 'payment save'])(
    'propagates %s failure so the transaction rolls back all changes',
    async (stage) => {
      const f = createFixture();
      const before = structuredClone(f.state);
      const failure = new Error(`${stage} failed`);
      (stage === 'inventory save'
        ? f.inventorySave
        : f.paymentSave
      ).mockRejectedValueOnce(failure);
      await expect(f.service.confirmOrderReceived('11', '501')).rejects.toBe(
        failure,
      );
      expect(f.orderSave).toHaveBeenCalledTimes(1);
      expect(f.inventorySave).toHaveBeenCalledTimes(1);
      expect(f.state).toEqual(before);
      expect(f.log).toContain('rollback');
      expect(f.recordBehavior).not.toHaveBeenCalled();
      expect(f.publishBehavior).not.toHaveBeenCalled();
    },
  );

  it.each(['customer', 'seller'])(
    'preserves %s cancellation: release reservations without deducting stock',
    async (actor) => {
      const f = createFixture(OrderStatus.PENDING);
      const cancel = () =>
        actor === 'customer'
          ? f.service.cancelMyOrder('11', '501')
          : f.service.cancelOrderBySeller('21', '501');
      await expect(cancel()).resolves.toMatchObject({
        status: OrderStatus.CANCELLED,
      });
      expect(f.state.inventories).toEqual([
        { productId: '701', quantity: 10, reservedQuantity: 2 },
        { productId: '702', quantity: 4, reservedQuantity: 1 },
      ]);
      expect(f.state.group.totalAmount).toBe('0.00');
      expect(f.state.payment.amount).toBe('0.00');
      expect(f.state.payment.status).toBe(PaymentStatus.PENDING);
      await expect(cancel()).rejects.toBeInstanceOf(ConflictException);
      expect(f.inventorySave).toHaveBeenCalledTimes(1);
      expect(f.recordBehavior).not.toHaveBeenCalled();
    },
  );

  it('rejects completion of a cancelled order without deducting stock', async () => {
    const f = createFixture(OrderStatus.PENDING);
    await f.service.cancelMyOrder('11', '501');
    const cancelled = structuredClone(f.state);
    await expect(
      f.service.confirmOrderReceived('11', '501'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.state).toEqual(cancelled);
    expect(f.inventorySave).toHaveBeenCalledTimes(1);
    expect(f.recordBehavior).not.toHaveBeenCalled();
  });
});
