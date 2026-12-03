import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  CompanySettings,
  Client,
  PurchaseRecord,
  PaymentRecord,
  RenewalRecord,
  Quotation,
  Invoice,
  ExpenseRecord,
  DigitalAsset,
  ActivityLog,
  UserRole,
} from '../src/types';
import {
  initialCompanySettings,
  initialClients,
  initialPurchases,
  initialPayments,
  initialRenewals,
  initialQuotations,
  initialInvoices,
  initialExpenses,
  initialDigitalAssets,
  initialActivityLogs,
} from '../src/context/initialData';

export interface DatabaseStatus {
  connected: boolean;
  type: 'mysql' | 'server_persistent';
  host?: string;
  database?: string;
  message: string;
  counts: {
    clients: number;
    purchases: number;
    quotations: number;
    invoices: number;
    payments: number;
    renewals: number;
    expenses: number;
    assets: number;
    logs: number;
  };
}

function loadEnvConfig() {
  dotenv.config();
  const cwdEnv = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(cwdEnv)) {
    try {
      const currentDir = path.dirname(fileURLToPath(import.meta.url));
      const parentEnv = path.resolve(currentDir, '..', '.env');
      if (fs.existsSync(parentEnv)) {
        dotenv.config({ path: parentEnv });
      }
    } catch {
      // Ignore path resolution issues
    }
  }
}

loadEnvConfig();

export interface MappedDbError {
  statusCode: number;
  userMessage: string;
  code?: string;
}

export function logAndMapDatabaseError(
  err: any,
  context: string,
  fallbackMessage: string
): MappedDbError {
  const code = err?.code as string | undefined;
  const errno = err?.errno as number | undefined;
  const sqlState = err?.sqlState as string | undefined;
  const rawMessage = err?.sqlMessage || err?.message || String(err);

  console.error(`[MySQL Error] ${context}:`, {
    code: code || 'UNKNOWN',
    errno: errno ?? null,
    sqlState: sqlState || null,
    message: rawMessage,
  });

  if (err?.statusCode && err?.userMessage) {
    return { statusCode: err.statusCode, userMessage: err.userMessage, code };
  }

  switch (code) {
    case 'ER_DUP_ENTRY':
      return {
        statusCode: 409,
        code,
        userMessage: 'A record with this unique identifier already exists. Please try again.',
      };
    case 'ER_BAD_FIELD_ERROR':
      return {
        statusCode: 500,
        code,
        userMessage:
          'Database schema mismatch: one or more required columns are missing in MySQL. Check server logs for details.',
      };
    case 'ER_NO_SUCH_TABLE':
      return {
        statusCode: 500,
        code,
        userMessage: 'Required database table does not exist in MySQL. Please verify database schema.',
      };
    case 'ER_DATA_TOO_LONG':
      return {
        statusCode: 400,
        code,
        userMessage: 'One or more fields exceed the maximum allowed length in the database.',
      };
    case 'ER_BAD_NULL_ERROR':
    case 'ER_NO_DEFAULT_FOR_FIELD':
      return {
        statusCode: 400,
        code,
        userMessage: 'Required database field is missing or null.',
      };
    case 'ER_TRUNCATED_WRONG_VALUE':
    case 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD':
    case 'WARN_DATA_TRUNCATED':
      return {
        statusCode: 400,
        code,
        userMessage: 'One or more fields contain an invalid value or format for the database.',
      };
    case 'ER_NO_REFERENCED_ROW_2':
    case 'ER_ROW_IS_REFERENCED_2':
      return {
        statusCode: 400,
        code,
        userMessage: 'Database foreign key constraint prevented this operation.',
      };
    case 'DB_NOT_CONNECTED':
    case 'ECONNREFUSED':
    case 'ETIMEDOUT':
    case 'ENOTFOUND':
    case 'EHOSTUNREACH':
    case 'PROTOCOL_CONNECTION_LOST':
    case 'ER_ACCESS_DENIED_ERROR':
    case 'ER_DBACCESS_DENIED_ERROR':
    case 'ER_BAD_DB_ERROR':
      return {
        statusCode: 503,
        code,
        userMessage: 'Database connection unavailable. Please verify MySQL server status and credentials.',
      };
    default:
      return {
        statusCode: 500,
        code,
        userMessage: fallbackMessage,
      };
  }
}

function safeJsonParse<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value !== 'string') return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function toSafeNumber(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const JSON_DB_PATH = path.join(DATA_DIR, 'klyia_db.json');

export interface ServerUserRecord {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  status: 'Active' | 'Inactive' | 'Suspended';
}

export interface ServerSessionRecord {
  id: string;
  user_id: string;
  token_hash: string;
  ip_address?: string;
  user_agent?: string;
  expires_at: string;
}

export interface ServerPasswordResetRecord {
  id: number;
  email: string;
  token_hash: string;
  expires_at: string;
  used: boolean | number;
}

interface ServerDataStore {
  settings: CompanySettings;
  clients: Client[];
  purchases: PurchaseRecord[];
  payments: PaymentRecord[];
  renewals: RenewalRecord[];
  quotations: Quotation[];
  invoices: Invoice[];
  expenses: ExpenseRecord[];
  assets: DigitalAsset[];
  logs: ActivityLog[];
  users: ServerUserRecord[];
  sessions: ServerSessionRecord[];
  passwordResets: ServerPasswordResetRecord[];
}

function getDefaultUsers(): ServerUserRecord[] {
  const initialAdminPassword =
    process.env.ADMIN_PASSWORD ||
    process.env.INITIAL_ADMIN_PASSWORD ||
    'KlyiaTech@2026';
  const initialHash = bcrypt.hashSync(initialAdminPassword, 10);

  return [
    {
      id: 'usr-admin-klyia',
      name: 'Klyia Administrator',
      email: 'klyiatechnology@gmail.com',
      password_hash: initialHash,
      role: 'Admin',
      status: 'Active',
    },
    {
      id: 'usr-admin-01',
      name: 'Viru Patel',
      email: 'viru.patel513@gmail.com',
      password_hash: initialHash,
      role: 'Admin',
      status: 'Active',
    },
  ];
}

function loadInitialStore(): ServerDataStore {
  return {
    settings: initialCompanySettings,
    clients: initialClients,
    purchases: initialPurchases,
    payments: initialPayments,
    renewals: initialRenewals,
    quotations: initialQuotations,
    invoices: initialInvoices,
    expenses: initialExpenses,
    assets: initialDigitalAssets,
    logs: initialActivityLogs,
    users: getDefaultUsers(),
    sessions: [],
    passwordResets: [],
  };
}

class DatabaseManager {
  private pool: mysql.Pool | null = null;
  private isMySQLActive = false;
  private store: ServerDataStore;

  constructor() {
    if (this.isStrictMySQL()) {
      // Do not read or write local JSON storage when STRICT_MYSQL=true
      this.store = {
        settings: initialCompanySettings,
        clients: [],
        purchases: [],
        payments: [],
        renewals: [],
        quotations: [],
        invoices: [],
        expenses: [],
        assets: [],
        logs: [],
        users: [],
        sessions: [],
        passwordResets: [],
      };
    } else {
      this.ensureDataDirectory();
      this.store = this.readJSONStore();
      this.ensureStoreAuthUsers();
    }
  }

  private isStrictMySQL(): boolean {
    return (process.env.STRICT_MYSQL || '').trim().toLowerCase() === 'true';
  }

  private ensureMySQLConnection(operation: string): boolean {
    if (this.isMySQLActive && this.pool) {
      return true;
    }
    if (this.isStrictMySQL()) {
      const err: any = new Error(
        `MySQL database is not connected (STRICT_MYSQL=true) while executing ${operation}.`
      );
      err.code = 'DB_NOT_CONNECTED';
      throw err;
    }
    return false;
  }

  private ensureDataDirectory() {
    if (!fs.existsSync(DATA_DIR)) {
      try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      } catch (err) {
        console.error('Error creating data directory:', err);
      }
    }
  }

  private ensureStoreAuthUsers() {
    if (!this.store.users || !Array.isArray(this.store.users) || this.store.users.length === 0) {
      this.store.users = getDefaultUsers();
      this.persistStore();
      return;
    }

    const initialAdminPassword =
      process.env.ADMIN_PASSWORD ||
      process.env.INITIAL_ADMIN_PASSWORD ||
      'KlyiaTech@2026';
    const initialHash = bcrypt.hashSync(initialAdminPassword, 10);

    let changed = false;
    // 1. Ensure klyiatechnology@gmail.com exists
    const klyia = this.store.users.find(
      (u) => u.email.toLowerCase() === 'klyiatechnology@gmail.com'
    );
    if (!klyia) {
      this.store.users.push({
        id: 'usr-admin-klyia',
        name: 'Klyia Administrator',
        email: 'klyiatechnology@gmail.com',
        password_hash: initialHash,
        role: 'Admin',
        status: 'Active',
      });
      changed = true;
    } else if (!klyia.password_hash) {
      klyia.password_hash = initialHash;
      changed = true;
    }

    // 2. Ensure viru.patel513@gmail.com exists
    const viru = this.store.users.find(
      (u) => u.email.toLowerCase() === 'viru.patel513@gmail.com'
    );
    if (!viru) {
      this.store.users.push({
        id: 'usr-admin-01',
        name: 'Viru Patel',
        email: 'viru.patel513@gmail.com',
        password_hash: initialHash,
        role: 'Admin',
        status: 'Active',
      });
      changed = true;
    } else if (!viru.password_hash) {
      viru.password_hash = initialHash;
      changed = true;
    }

    if (!Array.isArray(this.store.sessions)) {
      this.store.sessions = [];
      changed = true;
    }
    if (!Array.isArray(this.store.passwordResets)) {
      this.store.passwordResets = [];
      changed = true;
    }

    if (changed) {
      this.persistStore();
    }
  }

  private readJSONStore(): ServerDataStore {
    try {
      if (fs.existsSync(JSON_DB_PATH)) {
        const raw = fs.readFileSync(JSON_DB_PATH, 'utf-8');
        const parsed = JSON.parse(raw);
        return {
          settings: parsed.settings || initialCompanySettings,
          clients: Array.isArray(parsed.clients) ? parsed.clients : initialClients,
          purchases: Array.isArray(parsed.purchases) ? parsed.purchases : initialPurchases,
          payments: Array.isArray(parsed.payments) ? parsed.payments : initialPayments,
          renewals: Array.isArray(parsed.renewals) ? parsed.renewals : initialRenewals,
          quotations: Array.isArray(parsed.quotations) ? parsed.quotations : initialQuotations,
          invoices: Array.isArray(parsed.invoices) ? parsed.invoices : initialInvoices,
          expenses: Array.isArray(parsed.expenses) ? parsed.expenses : initialExpenses,
          assets: Array.isArray(parsed.assets) ? parsed.assets : initialDigitalAssets,
          logs: Array.isArray(parsed.logs) ? parsed.logs : initialActivityLogs,
          users: Array.isArray(parsed.users) ? parsed.users : getDefaultUsers(),
          sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
          passwordResets: Array.isArray(parsed.passwordResets) ? parsed.passwordResets : [],
        };
      }
    } catch (e) {
      console.error('Error reading JSON store, initializing default:', e);
    }
    const initial = loadInitialStore();
    this.writeJSONStore(initial);
    return initial;
  }

  private lastMtime = 0;

  private checkFileStoreSync() {
    if (this.isMySQLActive) return;
    try {
      if (fs.existsSync(JSON_DB_PATH)) {
        const stats = fs.statSync(JSON_DB_PATH);
        if (stats.mtimeMs > this.lastMtime) {
          const raw = fs.readFileSync(JSON_DB_PATH, 'utf-8');
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            this.store = {
              settings: parsed.settings || this.store.settings,
              clients: Array.isArray(parsed.clients) ? parsed.clients : this.store.clients,
              purchases: Array.isArray(parsed.purchases) ? parsed.purchases : this.store.purchases,
              payments: Array.isArray(parsed.payments) ? parsed.payments : this.store.payments,
              renewals: Array.isArray(parsed.renewals) ? parsed.renewals : this.store.renewals,
              quotations: Array.isArray(parsed.quotations) ? parsed.quotations : this.store.quotations,
              invoices: Array.isArray(parsed.invoices) ? parsed.invoices : this.store.invoices,
              expenses: Array.isArray(parsed.expenses) ? parsed.expenses : this.store.expenses,
              assets: Array.isArray(parsed.assets) ? parsed.assets : this.store.assets,
              logs: Array.isArray(parsed.logs) ? parsed.logs : this.store.logs,
              users: Array.isArray(parsed.users) ? parsed.users : this.store.users,
              sessions: Array.isArray(parsed.sessions) ? parsed.sessions : this.store.sessions,
              passwordResets: Array.isArray(parsed.passwordResets) ? parsed.passwordResets : this.store.passwordResets,
            };
          }
          this.lastMtime = stats.mtimeMs;
        }
      }
    } catch (e) {
      // Ignore sync read error
    }
  }

  private writeJSONStore(data: ServerDataStore) {
    if (this.isStrictMySQL()) return;
    try {
      this.ensureDataDirectory();
      fs.writeFileSync(JSON_DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
      if (fs.existsSync(JSON_DB_PATH)) {
        this.lastMtime = fs.statSync(JSON_DB_PATH).mtimeMs;
      }
    } catch (e) {
      console.error('Error writing JSON store:', e);
    }
  }

  private persistStore() {
    if (this.isStrictMySQL()) return;
    this.writeJSONStore(this.store);
  }

  public async initialize(): Promise<void> {
    loadEnvConfig();
    const host = process.env.DB_HOST?.trim();
    const user = process.env.DB_USER?.trim();
    const password = process.env.DB_PASSWORD;
    const database = process.env.DB_NAME?.trim();
    const port = parseInt(process.env.DB_PORT || '3306', 10);
    const strictMySQL = this.isStrictMySQL();

    console.log(
      `[Database] Initializing (NODE_ENV=${process.env.NODE_ENV || 'development'}, STRICT_MYSQL=${strictMySQL}, DB_HOST=${host ? '[CONFIGURED]' : '[UNSET]'})`
    );

    if (host && user && database) {
      try {
        console.log(`[Database] Attempting connection to Hostinger MySQL at ${host}:${port}/${database}...`);
        this.pool = mysql.createPool({
          host,
          port,
          user,
          password: password || '',
          database,
          waitForConnections: true,
          connectionLimit: 10,
          queueLimit: 0,
          connectTimeout: 10000,
          enableKeepAlive: true,
          keepAliveInitialDelay: 0,
        });

        // Test connection
        const conn = await this.pool.getConnection();
        await conn.ping();
        conn.release();
        this.isMySQLActive = true;
        console.log('[Database] Successfully connected to MySQL pool.');

        // Initialize schema in MySQL
        await this.initMySQLTables();
        await this.initDefaultAdminUser();
      } catch (err: any) {
        console.error('[Database] MySQL connection failed:', {
          code: err?.code || 'UNKNOWN',
          errno: err?.errno ?? null,
          sqlState: err?.sqlState || null,
          message: err?.sqlMessage || err?.message,
        });
        this.isMySQLActive = false;
        this.pool = null;

        if (strictMySQL) {
          throw new Error(
            `[MySQL Failure] STRICT_MYSQL=true and unable to connect to MySQL at ${host}:${port}/${database} (${err?.code || err?.message}).`
          );
        }
        console.warn(`[Database] Falling back to local persistent storage (data/klyia_db.json).`);
      }
    } else {
      if (strictMySQL) {
        throw new Error(
          '[Configuration Error] STRICT_MYSQL=true requires DB_HOST, DB_USER, and DB_NAME environment variables.'
        );
      }
      console.log('[Database] DB_HOST not configured. Using local persistent storage (data/klyia_db.json) in non-strict mode.');
    }
  }

  private async ensureClientTableColumns(): Promise<void> {
    if (!this.pool) return;
    const [columnRows]: any = await this.pool.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients'`
    );
    const existingColumns = new Set<string>(
      (columnRows || []).map((row: any) => String(row.COLUMN_NAME).toLowerCase())
    );

    const requiredColumns: Array<{ name: string; definition: string }> = [
      { name: 'company_name', definition: "VARCHAR(255) DEFAULT ''" },
      { name: 'contact_person', definition: "VARCHAR(255) DEFAULT ''" },
      { name: 'whatsapp', definition: "VARCHAR(50) DEFAULT ''" },
      { name: 'email', definition: "VARCHAR(255) DEFAULT ''" },
      { name: 'gstin', definition: "VARCHAR(50) DEFAULT ''" },
      { name: 'pan', definition: "VARCHAR(50) DEFAULT ''" },
      { name: 'address', definition: 'TEXT' },
      { name: 'area', definition: "VARCHAR(255) DEFAULT ''" },
      { name: 'city', definition: "VARCHAR(100) DEFAULT ''" },
      { name: 'district', definition: "VARCHAR(100) DEFAULT ''" },
      { name: 'state', definition: "VARCHAR(100) DEFAULT ''" },
      { name: 'pincode', definition: "VARCHAR(20) DEFAULT ''" },
      { name: 'country', definition: "VARCHAR(100) DEFAULT 'India'" },
      { name: 'website', definition: "VARCHAR(255) DEFAULT ''" },
      { name: 'industry', definition: "VARCHAR(100) DEFAULT ''" },
      { name: 'client_type', definition: "VARCHAR(50) DEFAULT 'NEW CLIENT'" },
      { name: 'notes', definition: 'TEXT' },
      { name: 'last_purchase_date', definition: 'VARCHAR(50) DEFAULT NULL' },
      { name: 'next_renewal_date', definition: 'VARCHAR(50) DEFAULT NULL' },
      { name: 'status', definition: "VARCHAR(50) NOT NULL DEFAULT 'Active'" },
      { name: 'pipeline_stage', definition: "VARCHAR(100) NOT NULL DEFAULT 'Requirement Received'" },
      { name: 'map_url', definition: 'TEXT' },
      { name: 'assigned_to', definition: "VARCHAR(100) DEFAULT ''" },
      { name: 'services', definition: 'JSON' },
      { name: 'project_title', definition: "VARCHAR(255) DEFAULT ''" },
      { name: 'estimated_value', definition: 'DECIMAL(12,2) DEFAULT 0.00' },
      { name: 'total_bill_amount', definition: 'DECIMAL(12,2) DEFAULT 0.00' },
      { name: 'advance_received', definition: 'DECIMAL(12,2) DEFAULT 0.00' },
      { name: 'pending_amount', definition: 'DECIMAL(12,2) DEFAULT 0.00' },
      { name: 'due_date', definition: 'VARCHAR(50) DEFAULT NULL' },
      { name: 'payment_status', definition: "VARCHAR(50) DEFAULT 'Pending'" },
      { name: 'is_archived', definition: 'TINYINT(1) DEFAULT 0' },
      { name: 'archived_at', definition: 'VARCHAR(50) DEFAULT NULL' },
    ];

    for (const col of requiredColumns) {
      if (!existingColumns.has(col.name.toLowerCase())) {
        try {
          await this.pool.query(
            `ALTER TABLE \`clients\` ADD COLUMN \`${col.name}\` ${col.definition}`
          );
          console.log(`[Database] Added missing column clients.${col.name}`);
        } catch (alterErr: any) {
          console.error(`[Database] Failed adding column clients.${col.name}:`, {
            code: alterErr?.code,
            errno: alterErr?.errno,
            sqlState: alterErr?.sqlState,
            message: alterErr?.sqlMessage || alterErr?.message,
          });
          throw alterErr;
        }
      }
    }
  }

  private async initMySQLTables() {
    if (!this.pool) return;
    try {
      const candidates = [
        path.resolve(process.cwd(), 'server', 'schema.sql'),
        path.resolve(process.cwd(), 'dist', 'schema.sql'),
        path.resolve(process.cwd(), 'schema.sql'),
      ];
      const schemaPath = candidates.find((p) => fs.existsSync(p));
      if (schemaPath) {
        const rawSql = fs.readFileSync(schemaPath, 'utf-8');
        // Strip SQL single-line comments before splitting by semicolon so CREATE TABLE statements are preserved
        const cleanedSql = rawSql.replace(/^\s*--.*$/gm, '');
        const statements = cleanedSql
          .split(';')
          .map((s) => s.trim())
          .filter((s) => s.length > 0);

        for (const stmt of statements) {
          try {
            await this.pool.query(stmt);
          } catch (e: any) {
            if (e?.code !== 'ER_TABLE_EXISTS_ERROR') {
              console.error('[Database] Schema statement warning:', {
                code: e?.code,
                errno: e?.errno,
                message: e?.sqlMessage || e?.message,
              });
            }
          }
        }
      }

      await this.ensureClientTableColumns();
      console.log('[Database] MySQL tables and client columns verified.');
    } catch (e: any) {
      console.error('[Database] Error executing MySQL schema init:', {
        code: e?.code,
        errno: e?.errno,
        sqlState: e?.sqlState,
        message: e?.sqlMessage || e?.message,
      });
      if (this.isStrictMySQL()) {
        throw e;
      }
    }
  }

  private async initDefaultAdminUser() {
    if (!this.pool) return;
    try {
      const initialAdminPassword =
        process.env.ADMIN_PASSWORD ||
        process.env.INITIAL_ADMIN_PASSWORD ||
        'KlyiaTech@2026';
      const initialHash = bcrypt.hashSync(initialAdminPassword, 10);

      // 1. Initial administrator account: klyiatechnology@gmail.com
      const [klyiaRows]: any = await this.pool.query(
        'SELECT id, password_hash FROM users WHERE LOWER(email) = ?',
        ['klyiatechnology@gmail.com']
      );
      if (!klyiaRows || klyiaRows.length === 0) {
        await this.pool.query(
          `INSERT INTO users (id, name, email, password_hash, role, status)
           VALUES ('usr-admin-klyia', 'Klyia Administrator', 'klyiatechnology@gmail.com', ?, 'Admin', 'Active')`,
          [initialHash]
        );
        console.log('[Database] Created initial administrator account for klyiatechnology@gmail.com');
      } else if (!klyiaRows[0].password_hash) {
        // Only set if null - never overwrite existing password
        await this.pool.query(
          `UPDATE users SET password_hash = ? WHERE LOWER(email) = 'klyiatechnology@gmail.com'`,
          [initialHash]
        );
        console.log('[Database] Provisioned initial password hash for klyiatechnology@gmail.com');
      }

      // 2. Also ensure existing admin account (viru.patel513@gmail.com) has a secure password hash if unset
      const [viruRows]: any = await this.pool.query(
        'SELECT id, password_hash FROM users WHERE LOWER(email) = ?',
        ['viru.patel513@gmail.com']
      );
      if (!viruRows || viruRows.length === 0) {
        await this.pool.query(
          `INSERT INTO users (id, name, email, password_hash, role, status)
           VALUES ('usr-admin-01', 'Viru Patel', 'viru.patel513@gmail.com', ?, 'Admin', 'Active')`,
          [initialHash]
        );
      } else if (!viruRows[0].password_hash) {
        await this.pool.query(
          `UPDATE users SET password_hash = ? WHERE LOWER(email) = 'viru.patel513@gmail.com'`,
          [initialHash]
        );
      }
    } catch (e) {
      console.error('[Database] Non-fatal error during admin user initialization:', e);
    }
  }

  // -------------------------------------------------------------
  // DB STATUS
  // -------------------------------------------------------------
  public async getStatus(): Promise<DatabaseStatus> {
    if (this.isMySQLActive && this.pool) {
      try {
        const [clientRows]: any = await this.pool.query('SELECT COUNT(*) as count FROM clients WHERE is_archived = 0');
        const [purchaseRows]: any = await this.pool.query('SELECT COUNT(*) as count FROM purchases');
        const [quotationRows]: any = await this.pool.query('SELECT COUNT(*) as count FROM quotations');
        const [invoiceRows]: any = await this.pool.query('SELECT COUNT(*) as count FROM invoices');
        const [paymentRows]: any = await this.pool.query('SELECT COUNT(*) as count FROM payments');
        const [renewalRows]: any = await this.pool.query('SELECT COUNT(*) as count FROM renewals');
        const [expenseRows]: any = await this.pool.query('SELECT COUNT(*) as count FROM expenses');
        const [assetRows]: any = await this.pool.query('SELECT COUNT(*) as count FROM digital_assets');
        const [logRows]: any = await this.pool.query('SELECT COUNT(*) as count FROM activity_logs');

        return {
          connected: true,
          type: 'mysql',
          host: process.env.DB_HOST,
          database: process.env.DB_NAME,
          message: 'Connected to Hostinger MySQL Database',
          counts: {
            clients: clientRows[0]?.count || 0,
            purchases: purchaseRows[0]?.count || 0,
            quotations: quotationRows[0]?.count || 0,
            invoices: invoiceRows[0]?.count || 0,
            payments: paymentRows[0]?.count || 0,
            renewals: renewalRows[0]?.count || 0,
            expenses: expenseRows[0]?.count || 0,
            assets: assetRows[0]?.count || 0,
            logs: logRows[0]?.count || 0,
          },
        };
      } catch (err: any) {
        console.error('[MySQL Error] getStatus failed:', {
          code: err?.code,
          errno: err?.errno,
          sqlState: err?.sqlState,
          message: err?.sqlMessage || err?.message,
        });
        if (this.isStrictMySQL()) {
          return {
            connected: false,
            type: 'mysql',
            host: process.env.DB_HOST,
            database: process.env.DB_NAME,
            message: 'MySQL connection error while checking database status.',
            counts: {
              clients: 0,
              purchases: 0,
              quotations: 0,
              invoices: 0,
              payments: 0,
              renewals: 0,
              expenses: 0,
              assets: 0,
              logs: 0,
            },
          };
        }
      }
    }

    if (this.isStrictMySQL()) {
      return {
        connected: false,
        type: 'mysql',
        host: process.env.DB_HOST,
        database: process.env.DB_NAME,
        message: 'MySQL is not connected (STRICT_MYSQL=true).',
        counts: {
          clients: 0,
          purchases: 0,
          quotations: 0,
          invoices: 0,
          payments: 0,
          renewals: 0,
          expenses: 0,
          assets: 0,
          logs: 0,
        },
      };
    }

    return {
      connected: true,
      type: 'server_persistent',
      message: 'Active persistent server database (Local ACID file). Set DB_HOST in .env to connect Hostinger MySQL.',
      counts: {
        clients: this.store.clients.length,
        purchases: this.store.purchases.length,
        quotations: this.store.quotations.length,
        invoices: this.store.invoices.length,
        payments: this.store.payments.length,
        renewals: this.store.renewals.length,
        expenses: this.store.expenses.length,
        assets: this.store.assets.length,
        logs: this.store.logs.length,
      },
    };
  }

  // -------------------------------------------------------------
  // CLIENTS CRUD
  // -------------------------------------------------------------
  private mapClientRow(r: any): Client {
    const totalBillAmount = toSafeNumber(r.total_bill_amount, 0);
    const advanceReceived = toSafeNumber(r.advance_received, 0);
    const pendingAmount =
      r.pending_amount !== undefined && r.pending_amount !== null
        ? toSafeNumber(r.pending_amount, 0)
        : Math.max(0, totalBillAmount - advanceReceived);

    return {
      id: r.id,
      clientId: r.client_id,
      name: r.name,
      companyName: r.company_name || '',
      contactPerson: r.contact_person || '',
      phone: r.phone || '',
      whatsapp: r.whatsapp || '',
      email: r.email || '',
      gstin: r.gstin || '',
      pan: r.pan || '',
      address: r.address || '',
      area: r.area || '',
      city: r.city || '',
      district: r.district || '',
      state: r.state || '',
      pincode: r.pincode || '',
      country: r.country || 'India',
      website: r.website || '',
      industry: r.industry || '',
      clientType: r.client_type || 'NEW CLIENT',
      notes: r.notes || '',
      dateAdded: r.date_added,
      lastPurchaseDate: r.last_purchase_date || undefined,
      nextRenewalDate: r.next_renewal_date || undefined,
      status: r.status || 'Active',
      pipelineStage: r.pipeline_stage || 'Requirement Received',
      mapUrl: r.map_url || undefined,
      assignedTo: r.assigned_to || '',
      services: safeJsonParse<Client['services']>(r.services, []),
      projectTitle: r.project_title || '',
      estimatedValue: toSafeNumber(r.estimated_value, 0),
      totalBillAmount,
      advanceReceived,
      pendingAmount,
      dueDate: r.due_date || undefined,
      paymentStatus:
        r.payment_status ||
        (totalBillAmount > 0 && pendingAmount === 0
          ? 'Paid'
          : advanceReceived > 0
          ? 'Partially Paid'
          : 'Pending'),
      isArchived: Boolean(r.is_archived),
      archivedAt: r.archived_at || undefined,
    };
  }

  public async getClients(includeArchived = false): Promise<Client[]> {
    if (this.ensureMySQLConnection('getClients') && this.pool) {
      try {
        const query = includeArchived
          ? 'SELECT * FROM clients ORDER BY date_added DESC'
          : 'SELECT * FROM clients WHERE is_archived = 0 ORDER BY date_added DESC';
        const [rows]: any = await this.pool.query(query);
        return (rows || []).map((r: any) => this.mapClientRow(r));
      } catch (e: any) {
        console.error('[MySQL Error] getClients failed:', {
          code: e?.code,
          errno: e?.errno,
          sqlState: e?.sqlState,
          message: e?.sqlMessage || e?.message,
        });
        throw e;
      }
    }

    if (includeArchived) {
      return this.store.clients;
    }
    return this.store.clients.filter((c) => !c.isArchived);
  }

  public async getClientById(id: string): Promise<Client | null> {
    if (this.ensureMySQLConnection('getClientById') && this.pool) {
      try {
        const [rows]: any = await this.pool.query('SELECT * FROM clients WHERE id = ? LIMIT 1', [id]);
        if (!rows || rows.length === 0) return null;
        return this.mapClientRow(rows[0]);
      } catch (e: any) {
        console.error('[MySQL Error] getClientById failed:', {
          code: e?.code,
          errno: e?.errno,
          sqlState: e?.sqlState,
          message: e?.sqlMessage || e?.message,
        });
        throw e;
      }
    }

    return this.store.clients.find((c) => c.id === id) || null;
  }

  private async generateNextClientIdMySQL(): Promise<string> {
    if (!this.pool) return `KLY-CLI-${Date.now()}`;
    let prefix = 'KLY-CLI-';
    try {
      const [settingsRows]: any = await this.pool.query(
        'SELECT client_prefix FROM company_settings WHERE id = 1 LIMIT 1'
      );
      if (settingsRows && settingsRows.length > 0 && settingsRows[0].client_prefix) {
        prefix = String(settingsRows[0].client_prefix);
      }
    } catch {
      // Fallback to default prefix if company_settings row is absent
    }

    const [rows]: any = await this.pool.query('SELECT client_id FROM clients');
    let maxNum = 0;
    for (const r of rows || []) {
      const val = String(r.client_id || '');
      const match = val.match(/(\d+)$/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (Number.isFinite(num) && num > maxNum) {
          maxNum = num;
        }
      }
    }
    return `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
  }

  public async createClient(clientData: Partial<Client>): Promise<Client> {
    const cleanName = String(clientData.name || '').trim();
    if (!cleanName) {
      const validationErr: any = new Error('Client or Business Name is required.');
      validationErr.statusCode = 400;
      validationErr.userMessage = 'Client or Business Name is required.';
      throw validationErr;
    }

    const useMySQL = this.ensureMySQLConnection('createClient');
    const id =
      clientData.id || `cli-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const hasExplicitClientId = Boolean(clientData.clientId && String(clientData.clientId).trim());

    let clientId: string;
    if (hasExplicitClientId) {
      clientId = String(clientData.clientId).trim();
    } else if (useMySQL && this.pool) {
      clientId = await this.generateNextClientIdMySQL();
    } else {
      let maxNum = 0;
      for (const c of this.store.clients) {
        const match = String(c.clientId || '').match(/(\d+)$/);
        if (match) {
          const n = parseInt(match[1], 10);
          if (Number.isFinite(n) && n > maxNum) maxNum = n;
        }
      }
      clientId = `${this.store.settings.clientPrefix || 'KLY-CLI-'}${String(maxNum + 1).padStart(3, '0')}`;
    }

    const dateAdded = clientData.dateAdded || new Date().toISOString().split('T')[0];

    const totalBillAmount = toSafeNumber(clientData.totalBillAmount, 0);
    const advanceReceived = toSafeNumber(clientData.advanceReceived, 0);
    const pendingAmount =
      clientData.pendingAmount !== undefined
        ? toSafeNumber(clientData.pendingAmount, 0)
        : Math.max(0, totalBillAmount - advanceReceived);
    const dueDate = clientData.dueDate ? String(clientData.dueDate).trim() : undefined;
    const paymentStatus =
      clientData.paymentStatus ||
      (pendingAmount === 0 && totalBillAmount > 0
        ? 'Paid'
        : advanceReceived > 0
        ? 'Partially Paid'
        : 'Pending');

    const cleanPhone = String(clientData.phone || '').trim();
    const cleanWhatsapp = String(clientData.whatsapp || '').trim() || cleanPhone;

    const newClient: Client = {
      id,
      clientId,
      name: cleanName,
      companyName: String(clientData.companyName || '').trim() || cleanName,
      contactPerson: String(clientData.contactPerson || '').trim(),
      phone: cleanPhone,
      whatsapp: cleanWhatsapp,
      email: String(clientData.email || '').trim(),
      gstin: String(clientData.gstin || '').trim().toUpperCase(),
      pan: String(clientData.pan || '').trim().toUpperCase(),
      address: String(clientData.address || '').trim(),
      area: String(clientData.area || '').trim(),
      city:
        clientData.city !== undefined && clientData.city !== null
          ? String(clientData.city).trim()
          : 'Bhilai',
      district: String(clientData.district || '').trim(),
      state:
        clientData.state !== undefined && clientData.state !== null
          ? String(clientData.state).trim()
          : 'Chhattisgarh',
      pincode: String(clientData.pincode || '').trim(),
      country: String(clientData.country || 'India').trim() || 'India',
      website: String(clientData.website || '').trim(),
      industry: String(clientData.industry || 'Information Technology').trim(),
      clientType: clientData.clientType || 'NEW CLIENT',
      notes: String(clientData.notes || '').trim(),
      dateAdded,
      lastPurchaseDate: clientData.lastPurchaseDate ? String(clientData.lastPurchaseDate).trim() : undefined,
      nextRenewalDate: clientData.nextRenewalDate ? String(clientData.nextRenewalDate).trim() : undefined,
      status: clientData.status || 'Active',
      pipelineStage: clientData.pipelineStage || 'Requirement Received',
      mapUrl: clientData.mapUrl ? String(clientData.mapUrl).trim() : undefined,
      assignedTo: String(clientData.assignedTo || 'Viru Patel').trim(),
      services: Array.isArray(clientData.services) ? clientData.services : [],
      projectTitle: String(clientData.projectTitle || '').trim(),
      estimatedValue: toSafeNumber(clientData.estimatedValue, 0),
      totalBillAmount,
      advanceReceived,
      pendingAmount,
      dueDate,
      paymentStatus,
      isArchived: false,
    };

    if (useMySQL && this.pool) {
      const insertSql = `INSERT INTO clients (
        id, client_id, name, company_name, contact_person, phone, whatsapp, email,
        gstin, pan, address, area, city, district, state, pincode, country, website,
        industry, client_type, notes, date_added, last_purchase_date, next_renewal_date,
        status, pipeline_stage, map_url, assigned_to, services, project_title, estimated_value,
        total_bill_amount, advance_received, pending_amount, due_date, payment_status, is_archived
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

      const buildParams = (clientToInsert: Client) => [
        clientToInsert.id,
        clientToInsert.clientId,
        clientToInsert.name,
        clientToInsert.companyName,
        clientToInsert.contactPerson,
        clientToInsert.phone,
        clientToInsert.whatsapp,
        clientToInsert.email,
        clientToInsert.gstin,
        clientToInsert.pan,
        clientToInsert.address,
        clientToInsert.area,
        clientToInsert.city,
        clientToInsert.district,
        clientToInsert.state,
        clientToInsert.pincode,
        clientToInsert.country,
        clientToInsert.website,
        clientToInsert.industry,
        clientToInsert.clientType,
        clientToInsert.notes,
        clientToInsert.dateAdded,
        clientToInsert.lastPurchaseDate || null,
        clientToInsert.nextRenewalDate || null,
        clientToInsert.status,
        clientToInsert.pipelineStage,
        clientToInsert.mapUrl || null,
        clientToInsert.assignedTo,
        JSON.stringify(clientToInsert.services || []),
        clientToInsert.projectTitle,
        clientToInsert.estimatedValue,
        clientToInsert.totalBillAmount || 0,
        clientToInsert.advanceReceived || 0,
        clientToInsert.pendingAmount || 0,
        clientToInsert.dueDate || null,
        clientToInsert.paymentStatus || 'Pending',
        0,
      ];

      try {
        await this.pool.query(insertSql, buildParams(newClient));
        return newClient;
      } catch (err: any) {
        // Retry once with regenerated clientId on concurrent ER_DUP_ENTRY if clientId was auto-generated
        if (err?.code === 'ER_DUP_ENTRY' && !hasExplicitClientId) {
          try {
            newClient.clientId = await this.generateNextClientIdMySQL();
            await this.pool.query(insertSql, buildParams(newClient));
            return newClient;
          } catch (retryErr: any) {
            console.error('[MySQL Error] createClient retry failed:', {
              code: retryErr?.code,
              errno: retryErr?.errno,
              sqlState: retryErr?.sqlState,
              message: retryErr?.sqlMessage || retryErr?.message,
            });
            throw retryErr;
          }
        }
        console.error('[MySQL Error] createClient failed:', {
          code: err?.code,
          errno: err?.errno,
          sqlState: err?.sqlState,
          message: err?.sqlMessage || err?.message,
        });
        throw err;
      }
    }

    this.store.clients = [newClient, ...this.store.clients];
    this.persistStore();
    return newClient;
  }

  public async updateClient(id: string, updates: Partial<Client>): Promise<Client | null> {
    const useMySQL = this.ensureMySQLConnection('updateClient');
    const existing = await this.getClientById(id);
    if (!existing) return null;

    if (updates.name !== undefined && !String(updates.name).trim()) {
      const validationErr: any = new Error('Client or Business Name cannot be empty.');
      validationErr.statusCode = 400;
      validationErr.userMessage = 'Client or Business Name cannot be empty.';
      throw validationErr;
    }

    const totalBillAmount =
      updates.totalBillAmount !== undefined
        ? toSafeNumber(updates.totalBillAmount, 0)
        : toSafeNumber(existing.totalBillAmount, 0);
    const advanceReceived =
      updates.advanceReceived !== undefined
        ? toSafeNumber(updates.advanceReceived, 0)
        : toSafeNumber(existing.advanceReceived, 0);
    const pendingAmount =
      updates.pendingAmount !== undefined
        ? toSafeNumber(updates.pendingAmount, 0)
        : Math.max(0, totalBillAmount - advanceReceived);
    const dueDate =
      updates.dueDate !== undefined
        ? updates.dueDate
          ? String(updates.dueDate).trim()
          : undefined
        : existing.dueDate;
    const paymentStatus =
      updates.paymentStatus ||
      (pendingAmount === 0 && totalBillAmount > 0
        ? 'Paid'
        : advanceReceived > 0
        ? 'Partially Paid'
        : 'Pending');

    const updated: Client = {
      ...existing,
      ...updates,
      name: updates.name !== undefined ? String(updates.name).trim() : existing.name,
      companyName:
        updates.companyName !== undefined
          ? String(updates.companyName).trim()
          : existing.companyName,
      contactPerson:
        updates.contactPerson !== undefined
          ? String(updates.contactPerson).trim()
          : existing.contactPerson,
      phone: updates.phone !== undefined ? String(updates.phone).trim() : existing.phone,
      whatsapp:
        updates.whatsapp !== undefined ? String(updates.whatsapp).trim() : existing.whatsapp,
      email: updates.email !== undefined ? String(updates.email).trim() : existing.email,
      gstin:
        updates.gstin !== undefined
          ? String(updates.gstin).trim().toUpperCase()
          : existing.gstin,
      pan:
        updates.pan !== undefined ? String(updates.pan).trim().toUpperCase() : existing.pan,
      city: updates.city !== undefined ? String(updates.city).trim() : existing.city,
      district:
        updates.district !== undefined ? String(updates.district).trim() : existing.district,
      state: updates.state !== undefined ? String(updates.state).trim() : existing.state,
      pincode:
        updates.pincode !== undefined ? String(updates.pincode).trim() : existing.pincode,
      services:
        updates.services !== undefined
          ? Array.isArray(updates.services)
            ? updates.services
            : existing.services || []
          : existing.services || [],
      estimatedValue:
        updates.estimatedValue !== undefined
          ? toSafeNumber(updates.estimatedValue, 0)
          : toSafeNumber(existing.estimatedValue, 0),
      totalBillAmount,
      advanceReceived,
      pendingAmount,
      dueDate,
      paymentStatus,
    };

    if (useMySQL && this.pool) {
      try {
        await this.pool.query(
          `UPDATE clients SET
            name = ?, company_name = ?, contact_person = ?, phone = ?, whatsapp = ?, email = ?,
            gstin = ?, pan = ?, address = ?, area = ?, city = ?, district = ?, state = ?,
            pincode = ?, country = ?, website = ?, industry = ?, client_type = ?, notes = ?,
            status = ?, pipeline_stage = ?, map_url = ?, assigned_to = ?, services = ?,
            project_title = ?, estimated_value = ?,
            total_bill_amount = ?, advance_received = ?, pending_amount = ?, due_date = ?, payment_status = ?,
            is_archived = ?, archived_at = ?,
            last_purchase_date = ?, next_renewal_date = ?
           WHERE id = ?`,
          [
            updated.name,
            updated.companyName,
            updated.contactPerson,
            updated.phone,
            updated.whatsapp,
            updated.email,
            updated.gstin,
            updated.pan,
            updated.address,
            updated.area,
            updated.city,
            updated.district,
            updated.state,
            updated.pincode,
            updated.country,
            updated.website,
            updated.industry,
            updated.clientType,
            updated.notes,
            updated.status,
            updated.pipelineStage,
            updated.mapUrl || null,
            updated.assignedTo,
            JSON.stringify(updated.services || []),
            updated.projectTitle,
            updated.estimatedValue,
            updated.totalBillAmount || 0,
            updated.advanceReceived || 0,
            updated.pendingAmount || 0,
            updated.dueDate || null,
            updated.paymentStatus || 'Pending',
            updated.isArchived ? 1 : 0,
            updated.archivedAt || null,
            updated.lastPurchaseDate || null,
            updated.nextRenewalDate || null,
            id,
          ]
        );
        return updated;
      } catch (e: any) {
        console.error('[MySQL Error] updateClient failed:', {
          code: e?.code,
          errno: e?.errno,
          sqlState: e?.sqlState,
          message: e?.sqlMessage || e?.message,
        });
        throw e;
      }
    }

    this.store.clients = this.store.clients.map((c) => (c.id === id ? updated : c));
    this.persistStore();
    return updated;
  }

  public async archiveClient(id: string): Promise<boolean> {
    const client = await this.getClientById(id);
    if (!client) return false;
    await this.updateClient(id, {
      isArchived: true,
      status: 'Archived',
      archivedAt: new Date().toISOString(),
    });
    return true;
  }

  public async restoreClient(id: string): Promise<boolean> {
    const client = await this.getClientById(id);
    if (!client) return false;
    await this.updateClient(id, {
      isArchived: false,
      status: 'Active',
      archivedAt: undefined,
    });
    return true;
  }

  public async deleteClient(id: string): Promise<boolean> {
    if (this.ensureMySQLConnection('deleteClient') && this.pool) {
      const conn = await this.pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.query('DELETE FROM payments WHERE client_id = ?', [id]);
        await conn.query('DELETE FROM invoices WHERE client_id = ?', [id]);
        await conn.query('DELETE FROM quotations WHERE client_id = ?', [id]);
        await conn.query('DELETE FROM renewals WHERE client_id = ?', [id]);
        await conn.query('DELETE FROM purchases WHERE client_id = ?', [id]);
        await conn.query('DELETE FROM digital_assets WHERE client_id = ?', [id]);
        await conn.query('DELETE FROM clients WHERE id = ?', [id]);
        await conn.commit();
        return true;
      } catch (e: any) {
        await conn.rollback();
        console.error('[MySQL Error] deleteClient failed:', {
          code: e?.code,
          errno: e?.errno,
          sqlState: e?.sqlState,
          message: e?.sqlMessage || e?.message,
        });
        throw e;
      } finally {
        conn.release();
      }
    }


    this.store.clients = this.store.clients.filter((c) => c.id !== id);
    this.store.purchases = this.store.purchases.filter((p) => p.clientId !== id);
    this.store.quotations = this.store.quotations.filter((q) => q.clientId !== id);
    this.store.invoices = this.store.invoices.filter((i) => i.clientId !== id);
    this.store.payments = this.store.payments.filter((p) => p.clientId !== id);
    this.store.renewals = this.store.renewals.filter((r) => r.clientId !== id);
    this.persistStore();
    return true;
  }

  // -------------------------------------------------------------
  // PURCHASES (PROJECTS / SERVICES) CRUD
  // -------------------------------------------------------------
  public async getPurchases(): Promise<PurchaseRecord[]> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        const [rows]: any = await this.pool.query('SELECT * FROM purchases ORDER BY purchase_date DESC');
        return rows.map((r: any) => ({
          id: r.id,
          purchaseId: r.purchase_id,
          clientId: r.client_id,
          clientName: r.client_name,
          purchaseDate: r.purchase_date,
          serviceType: r.service_type,
          customServiceTitle: r.custom_service_title,
          description: r.description,
          baseAmount: Number(r.amount || 0),
          discount: Number(r.discount || 0),
          gstApplicable: Boolean(r.gst_applicable),
          gstPercent: Number(r.gst_percent || 18),
          isInterstate: Boolean(r.is_interstate),
          cgst: Number(r.cgst || 0),
          sgst: Number(r.sgst || 0),
          igst: Number(r.igst || 0),
          grandTotal: Number(r.grand_total || 0),
          advancePaid: Number(r.advance_paid || 0),
          balanceDue: Number(r.balance_due || 0),
          paymentStatus: r.payment_status,
          paymentMode: r.payment_mode,
          dueDate: r.due_date,
          renewalDate: r.renewal_date,
          notes: r.notes,
        }));
      } catch (e) {
        console.error('MySQL getPurchases error:', e);
        throw e;
      }
    }

    return this.store.purchases;
  }

  public async createPurchase(data: Partial<PurchaseRecord>): Promise<PurchaseRecord> {
    const id = data.id || `pur-${Date.now()}`;
    const nextNum = (await this.getPurchases()).length + 1;
    const purchaseId = data.purchaseId || `KLY-PUR-${String(nextNum).padStart(3, '0')}`;

    const newPurchase: PurchaseRecord = {
      id,
      purchaseId,
      clientId: data.clientId || '',
      clientName: data.clientName || '',
      purchaseDate: data.purchaseDate || new Date().toISOString().split('T')[0],
      serviceType: data.serviceType || 'Web Application',
      customServiceTitle: data.customServiceTitle || '',
      description: data.description || '',
      baseAmount: Number(data.baseAmount || 0),
      discount: Number(data.discount || 0),
      gstApplicable: data.gstApplicable ?? true,
      gstPercent: Number(data.gstPercent || 18),
      isInterstate: data.isInterstate ?? false,
      cgst: Number(data.cgst || 0),
      sgst: Number(data.sgst || 0),
      igst: Number(data.igst || 0),
      grandTotal: Number(data.grandTotal || 0),
      advancePaid: Number(data.advancePaid || 0),
      balanceDue: Number(data.balanceDue || 0),
      paymentStatus: data.paymentStatus || 'Pending',
      paymentMode: data.paymentMode || 'Bank Transfer',
      dueDate: data.dueDate,
      renewalDate: data.renewalDate,
      notes: data.notes || '',
    };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO purchases (
            id, purchase_id, client_id, client_name, purchase_date, service_type,
            custom_service_title, description, amount, discount, gst_applicable,
            gst_percent, is_interstate, cgst, sgst, igst, grand_total, advance_paid,
            balance_due, payment_status, payment_mode, due_date, renewal_date, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newPurchase.id,
            newPurchase.purchaseId,
            newPurchase.clientId,
            newPurchase.clientName,
            newPurchase.purchaseDate,
            newPurchase.serviceType,
            newPurchase.customServiceTitle,
            newPurchase.description,
            newPurchase.baseAmount,
            newPurchase.discount,
            newPurchase.gstApplicable ? 1 : 0,
            newPurchase.gstPercent,
            newPurchase.isInterstate ? 1 : 0,
            newPurchase.cgst,
            newPurchase.sgst,
            newPurchase.igst,
            newPurchase.grandTotal,
            newPurchase.advancePaid,
            newPurchase.balanceDue,
            newPurchase.paymentStatus,
            newPurchase.paymentMode,
            newPurchase.dueDate || null,
            newPurchase.renewalDate || null,
            newPurchase.notes,
          ]
        );
        return newPurchase;
      } catch (err) {
        console.error('MySQL insert purchase error:', err);
        throw err;
      }
    }


    this.store.purchases = [newPurchase, ...this.store.purchases];
    this.persistStore();
    return newPurchase;
  }

  public async updatePurchase(id: string, updates: Partial<PurchaseRecord>): Promise<PurchaseRecord | null> {
    const list = await this.getPurchases();
    const existing = list.find((p) => p.id === id);
    if (!existing) return null;
    const updated = { ...existing, ...updates };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `UPDATE purchases SET
            service_type = ?, custom_service_title = ?, description = ?, amount = ?,
            discount = ?, gst_percent = ?, grand_total = ?, advance_paid = ?,
            balance_due = ?, payment_status = ?, payment_mode = ?, renewal_date = ?, notes = ?
           WHERE id = ?`,
          [
            updated.serviceType,
            updated.customServiceTitle,
            updated.description,
            updated.baseAmount,
            updated.discount,
            updated.gstPercent,
            updated.grandTotal,
            updated.advancePaid,
            updated.balanceDue,
            updated.paymentStatus,
            updated.paymentMode,
            updated.renewalDate || null,
            updated.notes,
            id,
          ]
        );
        return updated;
      } catch (e) {
        console.error('MySQL update purchase error:', e);
        throw e;
      }
    }


    this.store.purchases = this.store.purchases.map((p) => (p.id === id ? updated : p));
    this.persistStore();
    return updated;
  }

  public async deletePurchase(id: string): Promise<boolean> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query('DELETE FROM purchases WHERE id = ?', [id]);
        return true;
      } catch (e) {
        console.error('MySQL delete purchase error:', e);
        throw e;
      }
    }


    this.store.purchases = this.store.purchases.filter((p) => p.id !== id);
    this.persistStore();
    return true;
  }

  // -------------------------------------------------------------
  // QUOTATIONS CRUD
  // -------------------------------------------------------------
  public async getQuotations(): Promise<Quotation[]> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        const [rows]: any = await this.pool.query('SELECT * FROM quotations ORDER BY quotation_date DESC');
        return rows.map((r: any) => ({
          id: r.id,
          quotationNumber: r.quotation_number,
          quotationDate: r.quotation_date,
          validUntil: r.valid_until,
          clientId: r.client_id,
          clientName: r.client_name,
          companyName: r.company_name,
          contactPerson: r.contact_person,
          phone: r.phone,
          email: r.email,
          gstin: r.gstin,
          address: r.address,
          items: typeof r.items === 'string' ? JSON.parse(r.items) : r.items || [],
          subtotal: Number(r.subtotal),
          discountTotal: Number(r.discount_total),
          taxableAmount: Number(r.taxable_amount),
          gstPercent: Number(r.gst_percent),
          isInterstate: Boolean(r.is_interstate),
          cgst: Number(r.cgst),
          sgst: Number(r.sgst),
          igst: Number(r.igst),
          grandTotal: Number(r.grand_total),
          status: r.status,
          notes: r.notes,
          terms: typeof r.terms === 'string' ? JSON.parse(r.terms) : r.terms || [],
        }));
      } catch (e) {
        console.error('MySQL getQuotations error:', e);
        throw e;
      }
    }

    return this.store.quotations;
  }

  public async createQuotation(data: Partial<Quotation>): Promise<Quotation> {
    const id = data.id || `qtn-${Date.now()}`;
    const nextNum = (await this.getQuotations()).length + 1;
    const quotationNumber =
      data.quotationNumber ||
      `${this.store.settings.quotationPrefix || 'KLY-QTN-2026-'}${String(nextNum).padStart(4, '0')}`;

    const newQuotation: Quotation = {
      id,
      quotationNumber,
      quotationDate: data.quotationDate || new Date().toISOString().split('T')[0],
      validUntil: data.validUntil || new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0],
      clientId: data.clientId || '',
      clientName: data.clientName || '',
      companyName: data.companyName || '',
      contactPerson: data.contactPerson || '',
      phone: data.phone || '',
      email: data.email || '',
      gstin: data.gstin || '',
      address: data.address || '',
      items: data.items || [],
      subtotal: Number(data.subtotal) || 0,
      discountTotal: Number(data.discountTotal) || 0,
      taxableAmount: Number(data.taxableAmount) || 0,
      gstPercent: Number(data.gstPercent) || 18,
      isInterstate: data.isInterstate ?? false,
      cgst: Number(data.cgst) || 0,
      sgst: Number(data.sgst) || 0,
      igst: Number(data.igst) || 0,
      grandTotal: Number(data.grandTotal) || 0,
      status: data.status || 'Draft',
      notes: data.notes || '',
      terms: data.terms || this.store.settings.quotationTerms || [],
    };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO quotations (
            id, quotation_number, quotation_date, valid_until, client_id, client_name,
            company_name, contact_person, phone, email, gstin, address, items,
            subtotal, discount_total, taxable_amount, gst_percent, is_interstate,
            cgst, sgst, igst, grand_total, status, notes, terms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newQuotation.id,
            newQuotation.quotationNumber,
            newQuotation.quotationDate,
            newQuotation.validUntil,
            newQuotation.clientId,
            newQuotation.clientName,
            newQuotation.companyName,
            newQuotation.contactPerson,
            newQuotation.phone,
            newQuotation.email,
            newQuotation.gstin,
            newQuotation.address,
            JSON.stringify(newQuotation.items),
            newQuotation.subtotal,
            newQuotation.discountTotal,
            newQuotation.taxableAmount,
            newQuotation.gstPercent,
            newQuotation.isInterstate ? 1 : 0,
            newQuotation.cgst,
            newQuotation.sgst,
            newQuotation.igst,
            newQuotation.grandTotal,
            newQuotation.status,
            newQuotation.notes,
            JSON.stringify(newQuotation.terms),
          ]
        );
        return newQuotation;
      } catch (err) {
        console.error('MySQL insert quotation error:', err);
        throw err;
      }
    }


    this.store.quotations = [newQuotation, ...this.store.quotations];
    this.persistStore();
    return newQuotation;
  }

  public async updateQuotation(id: string, updates: Partial<Quotation>): Promise<Quotation | null> {
    const list = await this.getQuotations();
    const existing = list.find((q) => q.id === id);
    if (!existing) return null;
    const updated = { ...existing, ...updates };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `UPDATE quotations SET
            status = ?, items = ?, subtotal = ?, discount_total = ?, taxable_amount = ?,
            cgst = ?, sgst = ?, igst = ?, grand_total = ?, notes = ?, valid_until = ?
           WHERE id = ?`,
          [
            updated.status,
            JSON.stringify(updated.items),
            updated.subtotal,
            updated.discountTotal,
            updated.taxableAmount,
            updated.cgst,
            updated.sgst,
            updated.igst,
            updated.grandTotal,
            updated.notes,
            updated.validUntil,
            id,
          ]
        );
        return updated;
      } catch (e) {
        console.error('MySQL update quotation error:', e);
        throw e;
      }
    }


    this.store.quotations = this.store.quotations.map((q) => (q.id === id ? updated : q));
    this.persistStore();
    return updated;
  }

  public async deleteQuotation(id: string): Promise<boolean> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query('DELETE FROM quotations WHERE id = ?', [id]);
        return true;
      } catch (e) {
        console.error('MySQL delete quotation error:', e);
        throw e;
      }
    }


    this.store.quotations = this.store.quotations.filter((q) => q.id !== id);
    this.persistStore();
    return true;
  }

  // -------------------------------------------------------------
  // INVOICES CRUD
  // -------------------------------------------------------------
  public async getInvoices(): Promise<Invoice[]> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        const [rows]: any = await this.pool.query('SELECT * FROM invoices ORDER BY invoice_date DESC');
        return rows.map((r: any) => ({
          id: r.id,
          invoiceNumber: r.invoice_number,
          quotationNumber: r.quotation_number,
          invoiceDate: r.invoice_date,
          dueDate: r.due_date,
          clientId: r.client_id,
          clientName: r.client_name,
          companyName: r.company_name,
          contactPerson: r.contact_person,
          phone: r.phone,
          email: r.email,
          gstin: r.gstin,
          address: r.address,
          items: typeof r.items === 'string' ? JSON.parse(r.items) : r.items || [],
          subtotal: Number(r.subtotal),
          discountTotal: Number(r.discount_total),
          taxableAmount: Number(r.taxable_amount),
          gstPercent: Number(r.gst_percent),
          isInterstate: Boolean(r.is_interstate),
          cgst: Number(r.cgst),
          sgst: Number(r.sgst),
          igst: Number(r.igst),
          grandTotal: Number(r.grand_total),
          paidAmount: Number(r.paid_amount),
          balanceDue: Number(r.balance_due),
          status: r.status,
          paymentTerms: r.payment_terms || 'Payment due on receipt',
          notes: r.notes,
        }));
      } catch (e) {
        console.error('MySQL getInvoices error:', e);
        throw e;
      }
    }

    return this.store.invoices;
  }

  public async createInvoice(data: Partial<Invoice>): Promise<Invoice> {
    const id = data.id || `inv-${Date.now()}`;
    const nextNum = (await this.getInvoices()).length + 1;
    const invoiceNumber =
      data.invoiceNumber ||
      `${this.store.settings.invoicePrefix || 'KLY-INV-2026-'}${String(nextNum).padStart(4, '0')}`;

    const newInvoice: Invoice = {
      id,
      invoiceNumber,
      quotationNumber: data.quotationNumber,
      invoiceDate: data.invoiceDate || new Date().toISOString().split('T')[0],
      dueDate: data.dueDate || new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0],
      clientId: data.clientId || '',
      clientName: data.clientName || '',
      companyName: data.companyName || '',
      contactPerson: data.contactPerson || '',
      phone: data.phone || '',
      email: data.email || '',
      gstin: data.gstin || '',
      address: data.address || '',
      items: data.items || [],
      subtotal: Number(data.subtotal) || 0,
      discountTotal: Number(data.discountTotal) || 0,
      taxableAmount: Number(data.taxableAmount) || 0,
      gstPercent: Number(data.gstPercent) || 18,
      isInterstate: data.isInterstate ?? false,
      cgst: Number(data.cgst) || 0,
      sgst: Number(data.sgst) || 0,
      igst: Number(data.igst) || 0,
      grandTotal: Number(data.grandTotal) || 0,
      paidAmount: Number(data.paidAmount) || 0,
      balanceDue: data.balanceDue !== undefined ? Number(data.balanceDue) : (Number(data.grandTotal) || 0),
      status: data.status || 'Unpaid',
      paymentTerms: data.paymentTerms || 'Payment due on receipt',
      notes: data.notes || '',
    };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO invoices (
            id, invoice_number, quotation_number, invoice_date, due_date, client_id, client_name,
            company_name, contact_person, phone, email, gstin, address, items,
            subtotal, discount_total, taxable_amount, gst_percent, is_interstate,
            cgst, sgst, igst, grand_total, paid_amount, balance_due, status, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newInvoice.id,
            newInvoice.invoiceNumber,
            newInvoice.quotationNumber || null,
            newInvoice.invoiceDate,
            newInvoice.dueDate,
            newInvoice.clientId,
            newInvoice.clientName,
            newInvoice.companyName,
            newInvoice.contactPerson,
            newInvoice.phone,
            newInvoice.email,
            newInvoice.gstin,
            newInvoice.address,
            JSON.stringify(newInvoice.items),
            newInvoice.subtotal,
            newInvoice.discountTotal,
            newInvoice.taxableAmount,
            newInvoice.gstPercent,
            newInvoice.isInterstate ? 1 : 0,
            newInvoice.cgst,
            newInvoice.sgst,
            newInvoice.igst,
            newInvoice.grandTotal,
            newInvoice.paidAmount,
            newInvoice.balanceDue,
            newInvoice.status,
            newInvoice.notes,
          ]
        );
        return newInvoice;
      } catch (err) {
        console.error('MySQL insert invoice error:', err);
        throw err;
      }
    }


    this.store.invoices = [newInvoice, ...this.store.invoices];
    this.persistStore();
    return newInvoice;
  }

  public async updateInvoice(id: string, updates: Partial<Invoice>): Promise<Invoice | null> {
    const list = await this.getInvoices();
    const existing = list.find((i) => i.id === id);
    if (!existing) return null;
    const updated = { ...existing, ...updates };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `UPDATE invoices SET
            paid_amount = ?, balance_due = ?, status = ?, notes = ?, due_date = ?
           WHERE id = ?`,
          [updated.paidAmount, updated.balanceDue, updated.status, updated.notes, updated.dueDate, id]
        );
        return updated;
      } catch (e) {
        console.error('MySQL update invoice error:', e);
        throw e;
      }
    }


    this.store.invoices = this.store.invoices.map((i) => (i.id === id ? updated : i));
    this.persistStore();
    return updated;
  }

  public async deleteInvoice(id: string): Promise<boolean> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query('DELETE FROM invoices WHERE id = ?', [id]);
        return true;
      } catch (e) {
        console.error('MySQL delete invoice error:', e);
        throw e;
      }
    }


    this.store.invoices = this.store.invoices.filter((i) => i.id !== id);
    this.persistStore();
    return true;
  }

  // -------------------------------------------------------------
  // PAYMENTS CRUD
  // -------------------------------------------------------------
  public async getPayments(): Promise<PaymentRecord[]> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        const [rows]: any = await this.pool.query('SELECT * FROM payments ORDER BY payment_date DESC');
        return rows.map((r: any) => ({
          id: r.id,
          receiptNo: r.receipt_no,
          clientId: r.client_id,
          clientName: r.client_name,
          paymentDate: r.payment_date,
          amount: Number(r.amount),
          paymentMode: r.payment_mode,
          referenceNo: r.reference_no,
          notes: r.notes,
          againstType: r.against_type,
          againstId: r.against_id,
          againstTitle: r.against_title,
        }));
      } catch (e) {
        console.error('MySQL getPayments error:', e);
        throw e;
      }
    }

    return this.store.payments;
  }

  public async createPayment(data: Partial<PaymentRecord>): Promise<PaymentRecord> {
    const id = data.id || `pay-${Date.now()}`;
    const nextNum = (await this.getPayments()).length + 1;
    const receiptNo =
      data.receiptNo ||
      `${this.store.settings.receiptPrefix || 'KLY-RCP-2026-'}${String(nextNum).padStart(4, '0')}`;

    const newPayment: PaymentRecord = {
      id,
      receiptNo,
      clientId: data.clientId || '',
      clientName: data.clientName || '',
      paymentDate: data.paymentDate || new Date().toISOString().split('T')[0],
      amount: Number(data.amount) || 0,
      paymentMode: data.paymentMode || 'Bank Transfer',
      referenceNo: data.referenceNo || '',
      notes: data.notes || '',
      againstType: data.againstType || 'Direct Advance',
      againstId: data.againstId,
      againstTitle: data.againstTitle || '',
    };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      const conn = await this.pool.getConnection();
      try {
        await conn.beginTransaction();

        await conn.query(
          `INSERT INTO payments (
            id, receipt_no, client_id, client_name, payment_date, amount, payment_mode,
            reference_no, notes, against_type, against_id, against_title
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newPayment.id,
            newPayment.receiptNo,
            newPayment.clientId,
            newPayment.clientName,
            newPayment.paymentDate,
            newPayment.amount,
            newPayment.paymentMode,
            newPayment.referenceNo,
            newPayment.notes,
            newPayment.againstType,
            newPayment.againstId || null,
            newPayment.againstTitle,
          ]
        );

        // If against Invoice, adjust invoice balance atomically in same transaction
        if (newPayment.againstType === 'Invoice' && newPayment.againstId) {
          await conn.query(
            `UPDATE invoices
             SET paid_amount = paid_amount + ?,
                 balance_due = GREATEST(0, grand_total - (paid_amount + ?)),
                 status = CASE WHEN (paid_amount + ?) >= grand_total THEN 'Paid' ELSE 'Partially Paid' END
             WHERE id = ?`,
            [newPayment.amount, newPayment.amount, newPayment.amount, newPayment.againstId]
          );
        }

        // If against Purchase, adjust purchase advance & balance atomically in transaction
        if (newPayment.againstType === 'Purchase' && newPayment.againstId) {
          await conn.query(
            `UPDATE purchases
             SET advance_paid = advance_paid + ?,
                 balance_due = GREATEST(0, grand_total - (advance_paid + ?)),
                 payment_status = CASE WHEN (advance_paid + ?) >= grand_total THEN 'Paid' ELSE 'Partial' END
             WHERE id = ?`,
            [newPayment.amount, newPayment.amount, newPayment.amount, newPayment.againstId]
          );
        }

        await conn.commit();
        return newPayment;
      } catch (err) {
        await conn.rollback();
        console.error('MySQL insert payment error:', err);
        throw err;
      } finally {
        conn.release();
      }
    }


    this.store.payments = [newPayment, ...this.store.payments];

    // Maintain in-memory mirror
    if (newPayment.againstType === 'Invoice' && newPayment.againstId) {
      const inv = this.store.invoices.find((i) => i.id === newPayment.againstId);
      if (inv) {
        const newPaid = (inv.paidAmount || 0) + newPayment.amount;
        const newBal = Math.max(0, inv.grandTotal - newPaid);
        inv.paidAmount = newPaid;
        inv.balanceDue = newBal;
        inv.status = newBal <= 0 ? 'Paid' : 'Partially Paid';
      }
    }

    if (newPayment.againstType === 'Purchase' && newPayment.againstId) {
      const pur = this.store.purchases.find((p) => p.id === newPayment.againstId);
      if (pur) {
        const newAdv = (pur.advancePaid || 0) + newPayment.amount;
        const newBal = Math.max(0, pur.grandTotal - newAdv);
        pur.advancePaid = newAdv;
        pur.balanceDue = newBal;
        pur.paymentStatus = newBal <= 0 ? 'Paid' : 'Partial';
      }
    }

    this.persistStore();
    return newPayment;
  }

  public async deletePayment(id: string): Promise<boolean> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query('DELETE FROM payments WHERE id = ?', [id]);
        return true;
      } catch (e) {
        console.error('MySQL delete payment error:', e);
        throw e;
      }
    }


    this.store.payments = this.store.payments.filter((p) => p.id !== id);
    this.persistStore();
    return true;
  }

  // -------------------------------------------------------------
  // RENEWALS CRUD
  // -------------------------------------------------------------
  public async getRenewals(): Promise<RenewalRecord[]> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        const [rows]: any = await this.pool.query('SELECT * FROM renewals ORDER BY renewal_date ASC');
        return rows.map((r: any) => ({
          id: r.id,
          clientId: r.client_id,
          clientName: r.client_name,
          serviceName: r.service_name,
          domainOrAsset: r.domain_or_asset,
          provider: r.provider,
          purchaseDate: r.purchase_date,
          expiryDate: r.expiry_date,
          renewalDate: r.renewal_date,
          renewalAmount: Number(r.renewal_amount),
          reminderDays: Number(r.reminder_days),
          status: r.status,
          notes: r.notes,
          lastReminderSentDate: r.last_reminder_sent_date,
        }));
      } catch (e) {
        console.error('MySQL getRenewals error:', e);
        throw e;
      }
    }

    return this.store.renewals;
  }

  public async createRenewal(data: Partial<RenewalRecord>): Promise<RenewalRecord> {
    const id = data.id || `ren-${Date.now()}`;
    const newRenewal: RenewalRecord = {
      id,
      clientId: data.clientId || '',
      clientName: data.clientName || '',
      serviceName: data.serviceName || '',
      domainOrAsset: data.domainOrAsset || '',
      provider: data.provider || 'Klyia Technology',
      purchaseDate: data.purchaseDate || new Date().toISOString().split('T')[0],
      expiryDate: data.expiryDate || new Date(Date.now() + 365 * 86400000).toISOString().split('T')[0],
      renewalDate: data.renewalDate || data.expiryDate || new Date(Date.now() + 365 * 86400000).toISOString().split('T')[0],
      renewalAmount: Number(data.renewalAmount) || 0,
      reminderDays: Number(data.reminderDays) || 30,
      status: data.status || 'Upcoming',
      notes: data.notes || '',
      lastReminderSentDate: data.lastReminderSentDate,
    };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO renewals (
            id, client_id, client_name, service_name, domain_or_asset, provider,
            purchase_date, expiry_date, renewal_date, renewal_amount, reminder_days,
            status, notes, last_reminder_sent_date
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newRenewal.id,
            newRenewal.clientId,
            newRenewal.clientName,
            newRenewal.serviceName,
            newRenewal.domainOrAsset,
            newRenewal.provider,
            newRenewal.purchaseDate,
            newRenewal.expiryDate,
            newRenewal.renewalDate,
            newRenewal.renewalAmount,
            newRenewal.reminderDays,
            newRenewal.status,
            newRenewal.notes,
            newRenewal.lastReminderSentDate || null,
          ]
        );
        return newRenewal;
      } catch (err) {
        console.error('MySQL insert renewal error:', err);
        throw err;
      }
    }


    this.store.renewals = [newRenewal, ...this.store.renewals];
    this.persistStore();
    return newRenewal;
  }

  public async updateRenewal(id: string, updates: Partial<RenewalRecord>): Promise<RenewalRecord | null> {
    const list = await this.getRenewals();
    const existing = list.find((r) => r.id === id);
    if (!existing) return null;
    const updated = { ...existing, ...updates };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `UPDATE renewals SET
            service_name = ?, renewal_date = ?, expiry_date = ?, renewal_amount = ?,
            status = ?, reminder_days = ?, notes = ?, last_reminder_sent_date = ?
           WHERE id = ?`,
          [
            updated.serviceName,
            updated.renewalDate,
            updated.expiryDate,
            updated.renewalAmount,
            updated.status,
            updated.reminderDays,
            updated.notes,
            updated.lastReminderSentDate || null,
            id,
          ]
        );
        return updated;
      } catch (e) {
        console.error('MySQL update renewal error:', e);
        throw e;
      }
    }


    this.store.renewals = this.store.renewals.map((r) => (r.id === id ? updated : r));
    this.persistStore();
    return updated;
  }

  public async deleteRenewal(id: string): Promise<boolean> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query('DELETE FROM renewals WHERE id = ?', [id]);
        return true;
      } catch (e) {
        console.error('MySQL delete renewal error:', e);
        throw e;
      }
    }


    this.store.renewals = this.store.renewals.filter((r) => r.id !== id);
    this.persistStore();
    return true;
  }

  // -------------------------------------------------------------
  // EXPENSES CRUD
  // -------------------------------------------------------------
  public async getExpenses(): Promise<ExpenseRecord[]> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        const [rows]: any = await this.pool.query('SELECT * FROM expenses ORDER BY date DESC');
        return rows.map((r: any) => ({
          id: r.id,
          expenseId: r.expense_id,
          date: r.date,
          category: r.category,
          customCategory: r.custom_category,
          amount: Number(r.amount),
          gstAmount: Number(r.gst_amount || 0),
          paymentMode: r.payment_mode,
          vendor: r.vendor,
          billInvoiceNumber: r.invoice_ref || r.bill_invoice_number,
          isRecurring: Boolean(r.is_recurring),
          recurringFrequency: r.recurring_period as any,
          nextDueDate: r.next_due_date,
          description: r.description,
          notes: r.notes,
        }));
      } catch (e) {
        console.error('MySQL getExpenses error:', e);
        throw e;
      }
    }

    return this.store.expenses;
  }

  public async createExpense(data: Partial<ExpenseRecord>): Promise<ExpenseRecord> {
    const id = data.id || `exp-${Date.now()}`;
    const nextNum = (await this.getExpenses()).length + 1;
    const expenseId = data.expenseId || `KLY-EXP-${String(nextNum).padStart(3, '0')}`;

    const newExpense: ExpenseRecord = {
      id,
      expenseId,
      date: data.date || new Date().toISOString().split('T')[0],
      category: data.category || 'Hosting',
      customCategory: data.customCategory,
      amount: Number(data.amount) || 0,
      gstAmount: Number(data.gstAmount) || 0,
      paymentMode: data.paymentMode || 'UPI',
      vendor: data.vendor || '',
      billInvoiceNumber: data.billInvoiceNumber,
      isRecurring: data.isRecurring ?? false,
      recurringFrequency: data.recurringFrequency || 'Monthly',
      nextDueDate: data.nextDueDate,
      description: data.description || '',
      notes: data.notes,
    };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO expenses (
            id, expense_id, date, category, amount, payment_mode, vendor,
            invoice_ref, is_recurring, recurring_period, next_due_date, description
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newExpense.id,
            newExpense.expenseId,
            newExpense.date,
            newExpense.category,
            newExpense.amount,
            newExpense.paymentMode,
            newExpense.vendor,
            newExpense.billInvoiceNumber || null,
            newExpense.isRecurring ? 1 : 0,
            newExpense.recurringFrequency || null,
            newExpense.nextDueDate || null,
            newExpense.description,
          ]
        );
        return newExpense;
      } catch (err) {
        console.error('MySQL insert expense error:', err);
        throw err;
      }
    }


    this.store.expenses = [newExpense, ...this.store.expenses];
    this.persistStore();
    return newExpense;
  }

  public async updateExpense(id: string, updates: Partial<ExpenseRecord>): Promise<ExpenseRecord | null> {
    const list = await this.getExpenses();
    const existing = list.find((e) => e.id === id);
    if (!existing) return null;
    const updated = { ...existing, ...updates };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `UPDATE expenses SET
            category = ?, amount = ?, payment_mode = ?, vendor = ?, description = ?,
            is_recurring = ?, recurring_period = ?, next_due_date = ?
           WHERE id = ?`,
          [
            updated.category,
            updated.amount,
            updated.paymentMode,
            updated.vendor,
            updated.description,
            updated.isRecurring ? 1 : 0,
            updated.recurringFrequency || null,
            updated.nextDueDate || null,
            id,
          ]
        );
        return updated;
      } catch (e) {
        console.error('MySQL update expense error:', e);
        throw e;
      }
    }


    this.store.expenses = this.store.expenses.map((e) => (e.id === id ? updated : e));
    this.persistStore();
    return updated;
  }

  public async deleteExpense(id: string): Promise<boolean> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query('DELETE FROM expenses WHERE id = ?', [id]);
        return true;
      } catch (e) {
        console.error('MySQL delete expense error:', e);
        throw e;
      }
    }


    this.store.expenses = this.store.expenses.filter((e) => e.id !== id);
    this.persistStore();
    return true;
  }

  // -------------------------------------------------------------
  // DIGITAL ASSETS CRUD
  // -------------------------------------------------------------
  public async getDigitalAssets(): Promise<DigitalAsset[]> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        const [rows]: any = await this.pool.query('SELECT * FROM digital_assets ORDER BY renewal_date ASC');
        return rows.map((r: any) => ({
          id: r.id,
          assetName: r.asset_name,
          serviceType: r.service_type,
          clientId: r.client_id,
          clientName: r.client_name,
          provider: r.provider,
          accountReference: r.login_url || r.account_reference,
          purchaseDate: r.purchase_date || new Date().toISOString().split('T')[0],
          expiryDate: r.expiry_date || new Date(Date.now() + 365 * 86400000).toISOString().split('T')[0],
          renewalDate: r.renewal_date,
          costPrice: Number(r.cost_price),
          sellingPrice: Number(r.selling_price),
          status: r.status,
          notes: r.notes,
        }));
      } catch (e) {
        console.error('MySQL getDigitalAssets error:', e);
        throw e;
      }
    }

    return this.store.assets;
  }

  public async createDigitalAsset(data: Partial<DigitalAsset>): Promise<DigitalAsset> {
    const id = data.id || `asset-${Date.now()}`;
    const newAsset: DigitalAsset = {
      id,
      assetName: data.assetName || '',
      serviceType: data.serviceType || 'Domain',
      clientId: data.clientId || '',
      clientName: data.clientName || '',
      provider: data.provider || 'Hostinger',
      customProvider: data.customProvider,
      accountReference: data.accountReference,
      purchaseDate: data.purchaseDate || new Date().toISOString().split('T')[0],
      expiryDate: data.expiryDate || new Date(Date.now() + 365 * 86400000).toISOString().split('T')[0],
      renewalDate: data.renewalDate || new Date(Date.now() + 365 * 86400000).toISOString().split('T')[0],
      costPrice: Number(data.costPrice) || 0,
      sellingPrice: Number(data.sellingPrice) || 0,
      status: data.status || 'Active',
      notes: data.notes,
    };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO digital_assets (
            id, asset_name, service_type, client_id, client_name, provider,
            login_url, renewal_date, cost_price, selling_price, status, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newAsset.id,
            newAsset.assetName,
            newAsset.serviceType,
            newAsset.clientId,
            newAsset.clientName,
            newAsset.provider,
            newAsset.accountReference || null,
            newAsset.renewalDate,
            newAsset.costPrice,
            newAsset.sellingPrice,
            newAsset.status,
            newAsset.notes || null,
          ]
        );
        return newAsset;
      } catch (err) {
        console.error('MySQL insert asset error:', err);
        throw err;
      }
    }


    this.store.assets = [newAsset, ...this.store.assets];
    this.persistStore();
    return newAsset;
  }

  public async updateDigitalAsset(id: string, updates: Partial<DigitalAsset>): Promise<DigitalAsset | null> {
    const list = await this.getDigitalAssets();
    const existing = list.find((a) => a.id === id);
    if (!existing) return null;
    const updated = { ...existing, ...updates };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `UPDATE digital_assets SET
            asset_name = ?, service_type = ?, provider = ?, renewal_date = ?,
            cost_price = ?, selling_price = ?, status = ?, notes = ?
           WHERE id = ?`,
          [
            updated.assetName,
            updated.serviceType,
            updated.provider,
            updated.renewalDate,
            updated.costPrice,
            updated.sellingPrice,
            updated.status,
            updated.notes || null,
            id,
          ]
        );
        return updated;
      } catch (e) {
        console.error('MySQL update asset error:', e);
        throw e;
      }
    }


    this.store.assets = this.store.assets.map((a) => (a.id === id ? updated : a));
    this.persistStore();
    return updated;
  }

  public async deleteDigitalAsset(id: string): Promise<boolean> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query('DELETE FROM digital_assets WHERE id = ?', [id]);
        return true;
      } catch (e) {
        console.error('MySQL delete asset error:', e);
        throw e;
      }
    }


    this.store.assets = this.store.assets.filter((a) => a.id !== id);
    this.persistStore();
    return true;
  }

  // -------------------------------------------------------------
  // COMPANY SETTINGS CRUD
  // -------------------------------------------------------------
  public async getSettings(): Promise<CompanySettings> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        const [rows]: any = await this.pool.query('SELECT * FROM company_settings WHERE id = 1');
        if (rows && rows.length > 0) {
          const r = rows[0];
          return {
            companyName: r.company_name,
            tagline: r.tagline,
            phone: r.phone,
            whatsapp: r.whatsapp,
            email: r.email,
            website: r.website,
            gstin: r.gstin,
            pan: r.pan,
            address: r.address,
            area: r.area,
            city: r.city,
            state: r.state,
            pincode: r.pincode,
            country: r.country,
            bankName: r.bank_name,
            accountHolder: r.account_holder,
            accountNumber: r.account_number,
            ifscCode: r.ifsc_code,
            branch: r.branch,
            upiId: r.upi_id,
            logoUrl: r.logo_url,
            quotationPrefix: r.quotation_prefix,
            invoicePrefix: r.invoice_prefix,
            receiptPrefix: r.receipt_prefix,
            clientPrefix: r.client_prefix,
            quotationValidityDays: r.quotation_validity_days,
            watermarkEnabled: true,
            watermarkText: r.company_name,
            watermarkOpacity: 0.05,
            defaultGstPercent: Number(r.default_gst_percent) || 18,
            quotationTerms: typeof r.quotation_terms === 'string' ? JSON.parse(r.quotation_terms) : r.quotation_terms || [],
            serviceCategories: typeof r.service_categories === 'string' ? JSON.parse(r.service_categories) : r.service_categories || [],
            expenseCategories: typeof r.expense_categories === 'string' ? JSON.parse(r.expense_categories) : r.expense_categories || [],
          };
        }
      } catch (e) {
        console.error('MySQL getSettings error:', e);
        throw e;
      }
    }

    return this.store.settings;
  }

  public async updateSettings(updates: Partial<CompanySettings>): Promise<CompanySettings> {
    const current = await this.getSettings();
    const updated = { ...current, ...updates };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO company_settings (
            id, company_name, tagline, phone, whatsapp, email, website, gstin, pan,
            address, area, city, state, pincode, country, bank_name, account_holder,
            account_number, ifsc_code, branch, upi_id, logo_url, quotation_prefix,
            invoice_prefix, receipt_prefix, client_prefix, quotation_validity_days,
            default_gst_percent, quotation_terms, service_categories, expense_categories
          ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            company_name = VALUES(company_name), tagline = VALUES(tagline), phone = VALUES(phone),
            whatsapp = VALUES(whatsapp), email = VALUES(email), website = VALUES(website),
            gstin = VALUES(gstin), pan = VALUES(pan), address = VALUES(address),
            area = VALUES(area), city = VALUES(city), state = VALUES(state), pincode = VALUES(pincode),
            country = VALUES(country), bank_name = VALUES(bank_name), account_holder = VALUES(account_holder),
            account_number = VALUES(account_number), ifsc_code = VALUES(ifsc_code), branch = VALUES(branch),
            upi_id = VALUES(upi_id), logo_url = VALUES(logo_url), quotation_prefix = VALUES(quotation_prefix),
            invoice_prefix = VALUES(invoice_prefix), receipt_prefix = VALUES(receipt_prefix),
            client_prefix = VALUES(client_prefix), quotation_validity_days = VALUES(quotation_validity_days),
            default_gst_percent = VALUES(default_gst_percent), quotation_terms = VALUES(quotation_terms),
            service_categories = VALUES(service_categories), expense_categories = VALUES(expense_categories)`,
          [
            updated.companyName,
            updated.tagline,
            updated.phone,
            updated.whatsapp,
            updated.email,
            updated.website,
            updated.gstin,
            updated.pan,
            updated.address,
            updated.area,
            updated.city,
            updated.state,
            updated.pincode,
            updated.country,
            updated.bankName,
            updated.accountHolder,
            updated.accountNumber,
            updated.ifscCode,
            updated.branch,
            updated.upiId,
            updated.logoUrl,
            updated.quotationPrefix,
            updated.invoicePrefix,
            updated.receiptPrefix,
            updated.clientPrefix,
            updated.quotationValidityDays,
            updated.defaultGstPercent,
            JSON.stringify(updated.quotationTerms),
            JSON.stringify(updated.serviceCategories),
            JSON.stringify(updated.expenseCategories),
          ]
        );
        return updated;
      } catch (e) {
        console.error('MySQL updateSettings error:', e);
        throw e;
      }
    }


    this.store.settings = updated;
    this.persistStore();
    return updated;
  }

  // -------------------------------------------------------------
  // ACTIVITY LOGS
  // -------------------------------------------------------------
  public async getLogs(): Promise<ActivityLog[]> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        const [rows]: any = await this.pool.query('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 200');
        return rows.map((r: any) => ({
          id: r.id,
          timestamp: r.timestamp,
          action: r.action,
          details: r.details,
          userName: r.user_name,
          userRole: (r.user_role as UserRole) || 'Admin',
          entityType: r.entity_type,
          entityId: r.entity_id,
        }));
      } catch (e) {
        console.error('MySQL getLogs error:', e);
        throw e;
      }
    }

    return this.store.logs;
  }

  public async createLog(data: Partial<ActivityLog>): Promise<ActivityLog> {
    const id = data.id || `log-${Date.now()}`;
    const newLog: ActivityLog = {
      id,
      timestamp: data.timestamp || new Date().toISOString(),
      action: data.action || '',
      details: data.details || '',
      userName: data.userName || 'Viru Patel',
      userRole: data.userRole || 'Admin',
      entityType: data.entityType || 'Client',
      entityId: data.entityId,
    };

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO activity_logs (id, timestamp, action, details, user_name, entity_type, entity_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [newLog.id, newLog.timestamp, newLog.action, newLog.details, newLog.userName, newLog.entityType, newLog.entityId || null]
        );
        return newLog;
      } catch (e) {
        console.error('MySQL createLog error:', e);
        throw e;
      }
    }


    this.store.logs = [newLog, ...this.store.logs.slice(0, 199)];
    this.persistStore();
    return newLog;
  }

  // -------------------------------------------------------------
  // EXPORT / IMPORT / RESET
  // -------------------------------------------------------------
  public async exportAll(): Promise<ServerDataStore> {
    return {
      settings: await this.getSettings(),
      clients: await this.getClients(true),
      purchases: await this.getPurchases(),
      payments: await this.getPayments(),
      renewals: await this.getRenewals(),
      quotations: await this.getQuotations(),
      invoices: await this.getInvoices(),
      expenses: await this.getExpenses(),
      assets: await this.getDigitalAssets(),
      logs: await this.getLogs(),
      users: (this.store.users || []).map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        password_hash: '', // Never expose password hashes in exports
        role: u.role,
        status: u.status,
      })),
      sessions: [],
      passwordResets: [],
    };
  }

  public async importAll(data: any): Promise<boolean> {
    if (!data || typeof data !== 'object') return false;

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      const conn = await this.pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.query('SET FOREIGN_KEY_CHECKS = 0');
        await conn.query('TRUNCATE TABLE payments');
        await conn.query('TRUNCATE TABLE invoices');
        await conn.query('TRUNCATE TABLE quotations');
        await conn.query('TRUNCATE TABLE renewals');
        await conn.query('TRUNCATE TABLE purchases');
        await conn.query('TRUNCATE TABLE expenses');
        await conn.query('TRUNCATE TABLE digital_assets');
        await conn.query('TRUNCATE TABLE clients');
        await conn.query('SET FOREIGN_KEY_CHECKS = 1');
        await conn.commit();
      } catch (e) {
        await conn.rollback();
        console.error('MySQL truncate error on import:', e);
        throw e;
      } finally {
        conn.release();
      }

      if (data.settings) await this.updateSettings(data.settings);
      if (Array.isArray(data.clients)) {
        for (const client of data.clients) await this.createClient(client);
      }
      if (Array.isArray(data.purchases)) {
        for (const pur of data.purchases) await this.createPurchase(pur);
      }
      if (Array.isArray(data.quotations)) {
        for (const qtn of data.quotations) await this.createQuotation(qtn);
      }
      if (Array.isArray(data.invoices)) {
        for (const inv of data.invoices) await this.createInvoice(inv);
      }
      if (Array.isArray(data.payments)) {
        for (const pay of data.payments) await this.createPayment(pay);
      }
      if (Array.isArray(data.renewals)) {
        for (const ren of data.renewals) await this.createRenewal(ren);
      }
      if (Array.isArray(data.expenses)) {
        for (const exp of data.expenses) await this.createExpense(exp);
      }
      if (Array.isArray(data.assets)) {
        for (const asset of data.assets) await this.createDigitalAsset(asset);
      }
      return true;
    }


    if (data.settings) this.store.settings = data.settings;
    if (Array.isArray(data.clients)) this.store.clients = data.clients;
    if (Array.isArray(data.purchases)) this.store.purchases = data.purchases;
    if (Array.isArray(data.payments)) this.store.payments = data.payments;
    if (Array.isArray(data.renewals)) this.store.renewals = data.renewals;
    if (Array.isArray(data.quotations)) this.store.quotations = data.quotations;
    if (Array.isArray(data.invoices)) this.store.invoices = data.invoices;
    if (Array.isArray(data.expenses)) this.store.expenses = data.expenses;
    if (Array.isArray(data.assets)) this.store.assets = data.assets;
    if (Array.isArray(data.logs)) this.store.logs = data.logs;

    this.persistStore();
    return true;
  }

  public async purgeAllBusinessData(): Promise<void> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      const conn = await this.pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.query('SET FOREIGN_KEY_CHECKS = 0');
        // Delete in foreign-key-safe order
        await conn.query('TRUNCATE TABLE payments');
        await conn.query('TRUNCATE TABLE invoices');
        await conn.query('TRUNCATE TABLE quotations');
        await conn.query('TRUNCATE TABLE renewals');
        await conn.query('TRUNCATE TABLE purchases');
        await conn.query('TRUNCATE TABLE expenses');
        await conn.query('TRUNCATE TABLE digital_assets');
        await conn.query('TRUNCATE TABLE clients');
        await conn.query('TRUNCATE TABLE activity_logs');
        await conn.query('SET FOREIGN_KEY_CHECKS = 1');
        await conn.commit();
        console.log('[Database] Successfully purged all transactional business data from MySQL.');
      } catch (e) {
        await conn.rollback();
        console.error('MySQL truncate error on purge:', e);
        throw e;
      } finally {
        conn.release();
      }
      return;
    }


    // Server-side persistent storage purge
    this.store.clients = [];
    this.store.purchases = [];
    this.store.payments = [];
    this.store.renewals = [];
    this.store.quotations = [];
    this.store.invoices = [];
    this.store.expenses = [];
    this.store.assets = [];
    this.store.logs = [];
    this.persistStore();
    console.log('[Database] Purged all business data from local persistent store.');
  }

  public async resetSample(): Promise<void> {
    await this.purgeAllBusinessData();
  }

  // -------------------------------------------------------------
  // USER & AUTHENTICATION MANAGEMENT
  // -------------------------------------------------------------
  public async getUserByIdentifier(identifier: string): Promise<any | null> {
    const clean = (identifier || '').trim().toLowerCase();
    if (!clean) return null;

    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        const [rows]: any = await this.pool.query(
          'SELECT id, name, email, password_hash, role, status FROM users WHERE LOWER(email) = ? OR id = ? OR LOWER(name) = ? LIMIT 1',
          [clean, identifier.trim(), clean]
        );
        return rows && rows.length > 0 ? rows[0] : null;
      } catch (e) {
        console.error('MySQL getUserByIdentifier error:', e);
        throw e;
      }
    }


    this.checkFileStoreSync();
    const found = this.store.users?.find(
      (u) =>
        u.email.toLowerCase() === clean ||
        u.id === identifier.trim() ||
        u.name.toLowerCase() === clean
    );
    return found || null;
  }

  public async updateUserPassword(email: string, passwordHash: string): Promise<boolean> {
    const clean = (email || '').trim().toLowerCase();
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          'UPDATE users SET password_hash = ?, updated_at = NOW() WHERE LOWER(email) = ?',
          [passwordHash, clean]
        );
      } catch (e) {
        console.error('MySQL updateUserPassword error:', e);
        throw e;
      }
    }


    if (Array.isArray(this.store.users)) {
      const user = this.store.users.find((u) => u.email.toLowerCase() === clean);
      if (user) {
        user.password_hash = passwordHash;
        this.persistStore();
      }
    }
    return true;
  }

  public async createSessionRecord(session: {
    id: string;
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<void> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO user_sessions (id, user_id, token_hash, ip_address, user_agent, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            session.id,
            session.userId,
            session.tokenHash,
            session.ipAddress || null,
            session.userAgent || null,
            session.expiresAt,
          ]
        );
        return;
      } catch (e) {
        console.error('MySQL createSessionRecord error:', e);
        throw e;
      }
    }


    if (!Array.isArray(this.store.sessions)) {
      this.store.sessions = [];
    }
    // Prune expired
    const now = Date.now();
    this.store.sessions = this.store.sessions.filter(
      (s) => new Date(s.expires_at).getTime() > now
    );
    this.store.sessions.push({
      id: session.id,
      user_id: session.userId,
      token_hash: session.tokenHash,
      ip_address: session.ipAddress,
      user_agent: session.userAgent,
      expires_at: session.expiresAt.toISOString(),
    });
    this.persistStore();
  }

  public async getSessionByTokenHash(tokenHash: string): Promise<any | null> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        const [rows]: any = await this.pool.query(
          `SELECT s.id as session_id, s.expires_at, s.user_id, u.name, u.email, u.role, u.status
           FROM user_sessions s
           JOIN users u ON s.user_id = u.id
           WHERE s.token_hash = ? AND s.expires_at > NOW()`,
          [tokenHash]
        );
        if (rows && rows.length > 0) {
          return rows[0];
        }
        return null;
      } catch (e) {
        console.error('MySQL getSessionByTokenHash error:', e);
      }
    }


    this.checkFileStoreSync();
    if (!Array.isArray(this.store.sessions)) return null;
    const now = Date.now();
    const session = this.store.sessions.find(
      (s) => s.token_hash === tokenHash && new Date(s.expires_at).getTime() > now
    );
    if (!session) return null;

    const user = this.store.users?.find((u) => u.id === session.user_id);
    if (!user) return null;

    return {
      session_id: session.id,
      expires_at: session.expires_at,
      user_id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
    };
  }

  public async deleteSessionByTokenHash(tokenHash: string): Promise<void> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query('DELETE FROM user_sessions WHERE token_hash = ?', [tokenHash]);
      } catch (e) {
        console.error('MySQL deleteSessionByTokenHash error:', e);
      }
    }

    if (Array.isArray(this.store.sessions)) {
      this.store.sessions = this.store.sessions.filter((s) => s.token_hash !== tokenHash);
      this.persistStore();
    }
  }

  public async deleteSessionsByUserId(userId: string): Promise<void> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query('DELETE FROM user_sessions WHERE user_id = ?', [userId]);
      } catch (e) {
        console.error('MySQL deleteSessionsByUserId error:', e);
      }
    }

    if (Array.isArray(this.store.sessions)) {
      this.store.sessions = this.store.sessions.filter((s) => s.user_id !== userId);
      this.persistStore();
    }
  }

  public async createPasswordResetRecord(
    email: string,
    tokenHash: string,
    expiresAt: Date
  ): Promise<void> {
    const clean = (email || '').trim().toLowerCase();
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query('UPDATE password_resets SET used = 1 WHERE LOWER(email) = ?', [clean]);
        await this.pool.query(
          'INSERT INTO password_resets (email, token_hash, expires_at) VALUES (?, ?, ?)',
          [clean, tokenHash, expiresAt]
        );
        return;
      } catch (e) {
        console.error('MySQL createPasswordResetRecord error:', e);
        throw e;
      }
    }


    if (!Array.isArray(this.store.passwordResets)) {
      this.store.passwordResets = [];
    }
    // Mark previous as used
    this.store.passwordResets.forEach((r) => {
      if (r.email.toLowerCase() === clean) {
        r.used = 1;
      }
    });
    this.store.passwordResets.push({
      id: Date.now(),
      email: clean,
      token_hash: tokenHash,
      expires_at: expiresAt.toISOString(),
      used: 0,
    });
    this.persistStore();
  }

  public async getPasswordResetByTokenHash(tokenHash: string): Promise<any | null> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        const [rows]: any = await this.pool.query(
          'SELECT id, email, token_hash, expires_at, used FROM password_resets WHERE token_hash = ? AND used = 0 AND expires_at > NOW() LIMIT 1',
          [tokenHash]
        );
        return rows && rows.length > 0 ? rows[0] : null;
      } catch (e) {
        console.error('MySQL getPasswordResetByTokenHash error:', e);
      }
    }


    this.checkFileStoreSync();
    if (!Array.isArray(this.store.passwordResets)) return null;
    const now = Date.now();
    const record = this.store.passwordResets.find(
      (r) =>
        r.token_hash === tokenHash &&
        !r.used &&
        new Date(r.expires_at).getTime() > now
    );
    return record || null;
  }

  public async markPasswordResetUsed(id: number): Promise<void> {
    if (this.ensureMySQLConnection('database operation') && this.pool) {
      try {
        await this.pool.query('UPDATE password_resets SET used = 1 WHERE id = ?', [id]);
      } catch (e) {
        console.error('MySQL markPasswordResetUsed error:', e);
      }
    }

    if (Array.isArray(this.store.passwordResets)) {
      const record = this.store.passwordResets.find((r) => r.id === id);
      if (record) {
        record.used = 1;
        this.persistStore();
      }
    }
  }
}

export const db = new DatabaseManager();
