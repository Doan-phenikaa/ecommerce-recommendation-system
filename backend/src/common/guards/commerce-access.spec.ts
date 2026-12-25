import type { ExecutionContext, Type } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { CartController } from '../../modules/cart/cart.controller.js';
import { CheckoutController } from '../../modules/checkout/checkout.controller.js';
import { ProductController } from '../../modules/product/product.controller.js';
import { UserRole } from '../enums/user-role.enum.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { RolesGuard } from './roles.guard.js';

function createExecutionContext(
  controller: Type<unknown>,
  handler: (...arguments_: never[]) => unknown,
  role: UserRole,
): ExecutionContext {
  return {
    getClass: () => controller,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => ({
        user: {
          userId: '1',
          fullName: 'Test User',
          email: 'test@example.com',
          phone: null,
          avatarUrl: null,
          role,
          isActive: true,
        },
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('commerce write access', () => {
  const guard = new RolesGuard(new Reflector());

  it.each([
    {
      name: 'product creation handler',
      target: ProductController.prototype.createProduct,
    },
    { name: 'cart controller', target: CartController },
    { name: 'checkout controller', target: CheckoutController },
  ])(
    'registers authentication before authorization on the $name',
    ({ target }) => {
      expect(new Reflector().get(GUARDS_METADATA, target)).toEqual([
        JwtAuthGuard,
        RolesGuard,
      ]);
    },
  );

  it.each([
    {
      name: 'product creation',
      controller: ProductController,
      handler: ProductController.prototype.createProduct,
      allowedRole: UserRole.SELLER,
      deniedRole: UserRole.CUSTOMER,
    },
    {
      name: 'adding a cart item',
      controller: CartController,
      handler: CartController.prototype.addItem,
      allowedRole: UserRole.CUSTOMER,
      deniedRole: UserRole.SELLER,
    },
    {
      name: 'checkout confirmation',
      controller: CheckoutController,
      handler: CheckoutController.prototype.confirmCheckout,
      allowedRole: UserRole.CUSTOMER,
      deniedRole: UserRole.SELLER,
    },
  ])(
    'allows the required role and denies the wrong role for $name',
    ({ controller, handler, allowedRole, deniedRole }) => {
      expect(
        guard.canActivate(
          createExecutionContext(controller, handler as never, allowedRole),
        ),
      ).toBe(true);
      expect(
        guard.canActivate(
          createExecutionContext(controller, handler as never, deniedRole),
        ),
      ).toBe(false);
    },
  );
});
