import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AnalyticsEvent } from '../analytics/analytics.events';
import { Role } from '../common/enums/role.enum';
import { MailerService } from '../mailer/mailer.service';
import { generateOtp } from '../common/utils/otp.util';
import { UsersService } from '../users/users.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly mailerService: MailerService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async register(dto: RegisterDto) {
    const normalizedEmail = dto.email.toLowerCase();
    const existing = await this.usersService.findByEmail(dto.email);
    const passwordHash = await bcrypt.hash(dto.password, 10);
    const otp = generateOtp();
    const role = this.isAdminEmail(normalizedEmail) ? Role.ADMIN : Role.USER;

    const ttlMinutes = Number(this.configService.get('OTP_TTL_MINUTES', '10'));
    const otpExpiresAt = new Date(Date.now() + ttlMinutes * 60_000);

    if (!existing) {
      await this.usersService.create({
        email: dto.email,
        passwordHash,
        otp,
        otpExpiresAt,
        role,
      });
    } else {
      if (existing.isVerified) {
        throw new BadRequestException('Email already registered');
      }

      await this.usersService.updateOtp(existing.id, passwordHash, otp, otpExpiresAt);
    }

    await this.mailerService.sendOtp(dto.email, otp);
    this.eventEmitter.emit(AnalyticsEvent.Track, {
      eventType: 'auth',
      action: 'auth.register',
      metadata: { email: dto.email.toLowerCase() },
    });

    return {
      message: 'Registration successful. OTP sent to email.',
    };
  }

  async verifyOtp(dto: VerifyOtpDto) {
    const user = await this.usersService.findByEmail(dto.email);
    if (!user) {
      throw new BadRequestException('Invalid email or OTP');
    }

    if (user.isVerified) {
      return {
        message: 'Account already verified',
        accessToken: this.jwtService.sign({
          sub: user.id,
          email: user.email,
          role: user.role,
        }),
      };
    }

    if (!user.otpCode || !user.otpExpiresAt || user.otpCode !== dto.otp) {
      throw new BadRequestException('Invalid email or OTP');
    }

    if (user.otpExpiresAt.getTime() < Date.now()) {
      throw new BadRequestException('OTP expired');
    }

    await this.usersService.markVerified(user.id);
    this.eventEmitter.emit(AnalyticsEvent.Track, {
      userId: user.id,
      eventType: 'auth',
      action: 'auth.verify',
      metadata: { email: user.email },
    });

    return {
      message: 'Account verified',
      accessToken: this.jwtService.sign({
        sub: user.id,
        email: user.email,
        role: user.role,
      }),
    };
  }

  async login(dto: LoginDto) {
    const user = await this.usersService.findByEmail(dto.email);
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (!user.isVerified) {
      throw new UnauthorizedException('Account is not verified');
    }

    this.eventEmitter.emit(AnalyticsEvent.Track, {
      userId: user.id,
      eventType: 'auth',
      action: 'auth.login',
      metadata: { email: user.email },
    });

    return {
      accessToken: this.jwtService.sign({
        sub: user.id,
        email: user.email,
        role: user.role,
      }),
    };
  }

  private isAdminEmail(email: string): boolean {
    const configured = this.configService.get<string>('ADMIN_EMAILS', '');
    const adminEmails = configured
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    return adminEmails.includes(email);
  }
}
