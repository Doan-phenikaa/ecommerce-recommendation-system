import { UnauthorizedException } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { compare } from 'bcrypt';
import type { DataSource } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '../../common/enums/user-role.enum.js';
import type { User } from '../user/entities/user.entity.js';
import type { UserService } from '../user/user.service.js';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';

vi.mock('bcrypt', () => ({
  compare: vi.fn(),
  hash: vi.fn(),
}));

describe('AuthService login', () => {
  const findByEmailWithPassword = vi.fn();
  const signAsync = vi.fn();
  let service: AuthService;

  const activeUser = {
    userId: '11',
    fullName: 'Market Nest Customer',
    email: 'customer@example.com',
    phone: '0900000000',
    avatarUrl: null,
    password: 'hashed-password',
    role: UserRole.CUSTOMER,
    isActive: true,
  } as User;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AuthService(
      {} as DataSource,
      { findByEmailWithPassword } as unknown as UserService,
      { signAsync } as unknown as JwtService,
      {
        accessSecret: 'access-secret',
        accessExpiresIn: '15m',
        refreshSecret: 'refresh-secret',
        refreshExpiresIn: '7d',
      },
    );
  });

  it('normalizes the email, verifies the password and returns both tokens', async () => {
    findByEmailWithPassword.mockResolvedValue(activeUser);
    vi.mocked(compare).mockResolvedValue(true);
    signAsync
      .mockResolvedValueOnce('access-token')
      .mockResolvedValueOnce('refresh-token');

    await expect(
      service.login({
        email: '  CUSTOMER@Example.COM ',
        password: 'correct-password',
      }),
    ).resolves.toEqual({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      user: {
        userId: '11',
        fullName: 'Market Nest Customer',
        email: 'customer@example.com',
        phone: '0900000000',
        avatarUrl: null,
        role: UserRole.CUSTOMER,
        isActive: true,
      },
    });

    expect(findByEmailWithPassword).toHaveBeenCalledWith(
      'customer@example.com',
    );
    expect(compare).toHaveBeenCalledWith(
      'correct-password',
      'hashed-password',
    );
    expect(signAsync).toHaveBeenNthCalledWith(1, {
      sub: '11',
      email: 'customer@example.com',
      role: UserRole.CUSTOMER,
    });
    expect(signAsync).toHaveBeenNthCalledWith(
      2,
      {
        sub: '11',
        email: 'customer@example.com',
        role: UserRole.CUSTOMER,
      },
      { secret: 'refresh-secret', expiresIn: '7d' },
    );
  });

  it('rejects an unknown email without attempting password comparison', async () => {
    findByEmailWithPassword.mockResolvedValue(null);

    await expect(
      service.login({ email: 'missing@example.com', password: 'password' }),
    ).rejects.toThrow(new UnauthorizedException('Email or password incorrect'));

    expect(compare).not.toHaveBeenCalled();
    expect(signAsync).not.toHaveBeenCalled();
  });

  it('rejects an incorrect password without issuing tokens', async () => {
    findByEmailWithPassword.mockResolvedValue(activeUser);
    vi.mocked(compare).mockResolvedValue(false);

    await expect(
      service.login({
        email: 'customer@example.com',
        password: 'incorrect-password',
      }),
    ).rejects.toThrow(new UnauthorizedException('Email or password incorrect'));

    expect(signAsync).not.toHaveBeenCalled();
  });

  it('rejects a locked account even when the password is correct', async () => {
    findByEmailWithPassword.mockResolvedValue({
      ...activeUser,
      isActive: false,
    });
    vi.mocked(compare).mockResolvedValue(true);

    await expect(
      service.login({
        email: 'customer@example.com',
        password: 'correct-password',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(signAsync).not.toHaveBeenCalled();
  });

  it('rejects malformed login input through the existing DTO rules', async () => {
    const dto = plainToInstance(LoginDto, {
      email: 'not-an-email',
      password: '',
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['email', 'password']),
    );
  });
});
