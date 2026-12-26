import mongoose from 'mongoose';
import PlatformFinance from '../models/PlatformFinance.js';
import PlatformFinanceAudit from '../models/PlatformFinanceAudit.js';
import PlatformFinanceBudget from '../models/PlatformFinanceBudget.js';
import PlatformFinanceCounterparty from '../models/PlatformFinanceCounterparty.js';
import PlatformFinanceRecurring from '../models/PlatformFinanceRecurring.js';
import User from '../models/User.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const TYPES = ['INCOME', 'EXPENSE'];
const ACTIONS = ['CREATE', 'UPDATE', 'DELETE'];
const SETTLEMENT_ACCOUNTS = ['CASH', 'BANK', 'UPI', 'CARD', 'OTHER'];
const TAX_TYPES = ['NONE', 'CGST_SGST', 'IGST'];
const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clamp = (value, fallback, max = 100) => Math.min(max, Math.max(1, Number.parseInt(value, 10) || fallback));

function dateValue(value, field) {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) throw new HttpError(400, `${field} must be a valid date.`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new HttpError(400, `${field} must be a valid date.`);
  return date;
}

function buildFilters(query, includeDeleted = false) {
  const filter = includeDeleted ? {} : { isDeleted: false };
  if (query.type) {
    if (!TYPES.includes(query.type)) throw new HttpError(400, 'Invalid finance entry type.');
    filter.type = query.type;
  }
  const from = dateValue(query.from, 'From date');
  const to = dateValue(query.to, 'To date');
  if (from && to && from > to) throw new HttpError(400, 'From date must be on or before the To date.');
  if (from || to) filter.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: new Date(to.getTime() + 86400000 - 1) } : {}) };
  if (query.search) {
    const rx = { $regex: escapeRegex(String(query.search).slice(0, 100)), $options: 'i' };
    filter.$or = [{ title: rx }, { category: rx }, { reference: rx }, { description: rx }, { counterparty: rx }, { invoiceNumber: rx }];
  }
  return filter;
}

function snapshot(entry) {
  if (!entry) return undefined;
  return {
    type: entry.type,
    title: entry.title,
    category: entry.category,
    amount: entry.amount,
    date: entry.date,
    paymentMethod: entry.paymentMethod || '',
    reference: entry.reference || '',
    description: entry.description || '',
    counterparty: entry.counterparty || '',
    counterpartyGstin: entry.counterpartyGstin || '',
    invoiceNumber: entry.invoiceNumber || '',
    taxRate: entry.taxRate || 0,
    taxAmount: entry.taxAmount || 0,
    taxType: entry.taxType || 'NONE',
    settlementAccount: entry.settlementAccount || 'BANK',
  };
}

const ACCOUNT_NAMES = {
  CASH: ['1000', 'Cash on hand'],
  BANK: ['1010', 'Bank account'],
  UPI: ['1020', 'UPI clearing'],
  CARD_RECEIVABLE: ['1030', 'Card settlement receivable'],
  CARD_PAYABLE: ['2010', 'Card payable'],
  OTHER: ['1090', 'Other settlement'],
  GST_INPUT_CGST: ['1210', 'Input CGST credit'],
  GST_INPUT_SGST: ['1220', 'Input SGST credit'],
  GST_INPUT_IGST: ['1230', 'Input IGST credit'],
  GST_OUTPUT_CGST: ['2210', 'Output CGST payable'],
  GST_OUTPUT_SGST: ['2220', 'Output SGST payable'],
  GST_OUTPUT_IGST: ['2230', 'Output IGST payable'],
  REVENUE: ['4000', 'Income'],
  EXPENSE: ['5000', 'Expenses'],
};

export function journalLines(entry) {
  const gross = Number(entry.amount);
  const tax = Number(entry.taxAmount || 0);
  const base = Math.round((gross - tax) * 100) / 100;
  const settlementKey = entry.settlementAccount === 'CARD'
    ? (entry.type === 'INCOME' ? 'CARD_RECEIVABLE' : 'CARD_PAYABLE')
    : entry.settlementAccount;
  const settlement = ACCOUNT_NAMES[settlementKey] || ACCOUNT_NAMES.BANK;
  const accountLine = (key, debit, credit) => {
    const [accountCode, accountName] = ACCOUNT_NAMES[key];
    return { accountCode, accountName, debit, credit };
  };
  const taxLines = (side, column) => {
    if (!tax) return [];
    if (entry.taxType === 'CGST_SGST') {
      const cgst = Math.floor(tax * 50) / 100;
      const sgst = Math.round((tax - cgst) * 100) / 100;
      return [
        accountLine(`GST_${side}_CGST`, column === 'debit' ? cgst : 0, column === 'credit' ? cgst : 0),
        accountLine(`GST_${side}_SGST`, column === 'debit' ? sgst : 0, column === 'credit' ? sgst : 0),
      ];
    }
    return [accountLine(`GST_${side}_IGST`, column === 'debit' ? tax : 0, column === 'credit' ? tax : 0)];
  };
  if (entry.type === 'INCOME') return [
    { accountCode: settlement[0], accountName: settlement[1], debit: gross, credit: 0 },
    accountLine('REVENUE', 0, base),
    ...taxLines('OUTPUT', 'credit'),
  ];
  return [
    accountLine('EXPENSE', base, 0),
    ...taxLines('INPUT', 'debit'),
    { accountCode: settlement[0], accountName: settlement[1], debit: 0, credit: gross },
  ];
}

const journalEvent = (kind, entry, lines) => ({
  kind,
  occurredAt: new Date(),
  date: entry.date,
  lines: kind === 'REVERSAL' ? lines.map(line => ({ ...line, debit: line.credit, credit: line.debit })) : lines,
});

function auditMetadata(req) {
  const ip = String(
    globalThis.__nodeServer
      ? req.ip || ''
      : req.get('x-schoolflow-client-ip') || req.get('cf-connecting-ip') || '',
  ).trim().slice(0, 100);
  return {
    ip,
    location: ip ? {
      city: String(req.get('x-schoolflow-cf-city') || '').slice(0, 100),
      region: String(req.get('x-schoolflow-cf-region') || '').slice(0, 100),
      country: String(req.get('x-schoolflow-cf-country') || req.get('cf-ipcountry') || '').slice(0, 100),
    } : { city: '', region: '', country: '' },
  };
}

async function recordAdminAudit(req, entityType, entityId, action, before, after, session) {
  const { ip, location } = auditMetadata(req);
  await PlatformFinanceAudit.create([{
    entityType, entityId, action, occurredAt: new Date(),
    actor: { userId: req.user._id, name: req.user.name, email: req.user.email, role: req.user.role },
    ip, location, ...(before ? { before } : {}), ...(after ? { after } : {}),
  }], { session });
}

async function withAuditTransaction(callback) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await callback(session); });
    return result;
  } finally {
    await session.endSession();
  }
}

function auditContext(req, action, before, after) {
  const { ip, location } = auditMetadata(req);
  return {
    action,
    occurredAt: new Date(),
    actor: { userId: req.user._id, name: req.user.name, email: req.user.email, role: req.user.role },
    ip,
    location,
    userAgent: String(req.get('user-agent') || '').slice(0, 500),
    ...(before ? { before } : {}),
    ...(after ? { after } : {}),
  };
}

function normalizeInput(body = {}) {
  if (!TYPES.includes(body.type)) throw new HttpError(400, 'Select Income or Expense.');
  const title = String(body.title || '').trim();
  const category = String(body.category || '').trim();
  if (!title || title.length > 150) throw new HttpError(400, 'Title is required and must be 150 characters or fewer.');
  if (!category || category.length > 80) throw new HttpError(400, 'Category is required and must be 80 characters or fewer.');
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 999999999999) throw new HttpError(400, 'Enter a valid amount greater than zero.');
  const inputDate = body.date instanceof Date ? body.date.toISOString().slice(0, 10) : String(body.date || '');
  if (!inputDate) throw new HttpError(400, 'Entry date is required.');
  const date = dateValue(inputDate, 'Entry date');
  const paymentMethod = String(body.paymentMethod || '').trim();
  const reference = String(body.reference || '').trim();
  const description = String(body.description || '').trim();
  const counterparty = String(body.counterparty || '').trim();
  const counterpartyGstin = String(body.counterpartyGstin || '').trim().toUpperCase();
  const invoiceNumber = String(body.invoiceNumber || '').trim();
  const taxRate = Number(body.taxRate || 0);
  const taxAmount = Number(body.taxAmount || 0);
  const taxType = body.taxType || 'NONE';
  const settlementAccount = body.settlementAccount || 'BANK';
  if (paymentMethod.length > 60 || reference.length > 100 || description.length > 2000 || counterparty.length > 150 || invoiceNumber.length > 100) throw new HttpError(400, 'A finance entry field is longer than allowed.');
  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100 || !Number.isFinite(taxAmount) || taxAmount < 0 || taxAmount > amount) throw new HttpError(400, 'Enter a valid GST rate and tax amount not greater than the entry total.');
  if (!TAX_TYPES.includes(taxType) || (taxAmount > 0 && taxType === 'NONE') || (taxAmount === 0 && taxType !== 'NONE')) throw new HttpError(400, 'Choose the matching GST treatment for the tax amount.');
  if (counterpartyGstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(counterpartyGstin)) throw new HttpError(400, 'Enter a valid 15-character GSTIN or leave it blank.');
  if (!SETTLEMENT_ACCOUNTS.includes(settlementAccount)) throw new HttpError(400, 'Select a valid settlement account.');
  return {
    type: body.type, title, category, amount: Math.round(amount * 100) / 100, date,
    paymentMethod, reference, description, counterparty, counterpartyGstin, invoiceNumber,
    taxRate: Math.round(taxRate * 100) / 100, taxAmount: Math.round(taxAmount * 100) / 100,
    taxType, settlementAccount,
  };
}

function csvCell(value) {
  const text = value == null ? '' : value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
  const safe = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

function sendCsv(res, filename, columns, rows) {
  const body = [columns.map(([, label]) => csvCell(label)).join(','), ...rows.map(row => columns.map(([key]) => csvCell(key.split('.').reduce((value, part) => value?.[part], row))).join(','))].join('\r\n');
  res.set('Content-Disposition', `attachment; filename="${filename}"`).type('text/csv; charset=utf-8').send(`\uFEFF${body}`);
}

export const listFinanceEntries = asyncHandler(async (req, res) => {
  const filter = buildFilters(req.query);
  const page = clamp(req.query.page, 1, 1000000), limit = clamp(req.query.limit, 20, 100);
  const chartStart = new Date();
  chartStart.setUTCDate(1);
  chartStart.setUTCHours(0, 0, 0, 0);
  chartStart.setUTCMonth(chartStart.getUTCMonth() - 11);
  const chartEndStart = filter.date?.$lte ? new Date(filter.date.$lte) : null;
  if (chartEndStart) {
    chartEndStart.setUTCDate(1);
    chartEndStart.setUTCHours(0, 0, 0, 0);
    chartEndStart.setUTCMonth(chartEndStart.getUTCMonth() - 11);
  }
  const monthlyDateFilter = { ...(filter.date || {}), $gte: filter.date?.$gte || chartEndStart || chartStart };
  const [items, total, groups, monthlyGroups] = await Promise.all([
    PlatformFinance.find(filter).sort({ date: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit)
      .populate('createdBy', 'name email').populate('updatedBy', 'name email').lean(),
    PlatformFinance.countDocuments(filter),
    PlatformFinance.aggregate([{ $match: filter }, { $group: { _id: '$type', total: { $sum: '$amount' } } }]),
    PlatformFinance.aggregate([
      { $match: { ...filter, date: monthlyDateFilter } },
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$date', timezone: 'Asia/Kolkata' } }, income: { $sum: { $cond: [{ $eq: ['$type', 'INCOME'] }, '$amount', 0] } }, expense: { $sum: { $cond: [{ $eq: ['$type', 'EXPENSE'] }, '$amount', 0] } } } },
      { $sort: { _id: 1 } },
    ]),
  ]);
  const income = groups.find(row => row._id === 'INCOME')?.total || 0;
  const expense = groups.find(row => row._id === 'EXPENSE')?.total || 0;
  res.json({ success: true, data: {
    items,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    totals: { income, expense, net: income - expense },
    monthlySummary: monthlyGroups.map(row => ({ month: row._id, income: row.income, expense: row.expense })),
  } });
});

export const createFinanceEntry = asyncHandler(async (req, res) => {
  const values = normalizeInput(req.body);
  const actorId = req.user._id;
  const entry = await PlatformFinance.create({
    ...values,
    createdBy: actorId,
    updatedBy: actorId,
    history: [auditContext(req, 'CREATE', null, snapshot(values))],
    journalHistory: [journalEvent('POST', values, journalLines(values))],
  });
  res.status(201).json({ success: true, data: { item: entry } });
});

export const updateFinanceEntry = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Finance entry not found.');
  const existing = await PlatformFinance.findOne({ _id: req.params.id, isDeleted: false }).lean();
  if (!existing) throw new HttpError(404, 'Finance entry not found.');
  const values = normalizeInput({ ...existing, ...req.body });
  const before = snapshot(existing), after = snapshot(values);
  const journalHistory = existing.journalHistory || [];
  const lastJournalEvent = journalHistory[journalHistory.length - 1];
  const hadJournal = journalHistory.length > 0;
  const existingLines = lastJournalEvent?.kind === 'POST' ? lastJournalEvent.lines : journalLines(existing);
  const journalEvents = [
    ...(hadJournal ? [journalEvent('REVERSAL', existing, existingLines)] : []),
    journalEvent('POST', values, journalLines(values)),
  ];
  const item = await PlatformFinance.findOneAndUpdate(
    { _id: existing._id, isDeleted: false, updatedAt: existing.updatedAt },
    { $set: { ...values, updatedBy: req.user._id }, $push: {
      history: auditContext(req, 'UPDATE', before, after),
      journalHistory: { $each: journalEvents },
    } },
    { new: true, runValidators: true },
  ).populate('createdBy', 'name email').populate('updatedBy', 'name email');
  if (!item) throw new HttpError(409, 'This entry changed or was deleted by another user. Refresh and try again.');
  res.json({ success: true, data: { item } });
});

export const deleteFinanceEntry = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Finance entry not found.');
  const existing = await PlatformFinance.findOne({ _id: req.params.id, isDeleted: false }).lean();
  if (!existing) throw new HttpError(404, 'Finance entry not found.');
  const before = snapshot(existing);
  const journalHistory = existing.journalHistory || [];
  const lastJournalEvent = journalHistory[journalHistory.length - 1];
  const existingLines = lastJournalEvent?.kind === 'POST' ? lastJournalEvent.lines : journalLines(existing);
  const journalEvents = [
    ...(journalHistory.length ? [] : [journalEvent('POST', existing, existingLines)]),
    journalEvent('REVERSAL', existing, existingLines),
  ];
  const item = await PlatformFinance.findOneAndUpdate(
    { _id: existing._id, isDeleted: false, updatedAt: existing.updatedAt },
    { $set: { isDeleted: true, updatedBy: req.user._id }, $push: {
      history: auditContext(req, 'DELETE', before, null),
      journalHistory: { $each: journalEvents },
    } },
    { new: true },
  );
  if (!item) throw new HttpError(409, 'This entry changed or was deleted by another user. Refresh and try again.');
  res.json({ success: true, message: 'Finance entry deleted and retained in the audit history.' });
});

function auditMatch(query) {
  const filter = {};
  if (query.type) {
    if (!TYPES.includes(query.type)) throw new HttpError(400, 'Invalid finance entry type.');
    filter.entryType = query.type;
  }
  const from = dateValue(query.from, 'From date');
  const to = dateValue(query.to, 'To date');
  if (from && to && from > to) throw new HttpError(400, 'From date must be on or before the To date.');
  if (from || to) filter.occurredAt = {
    ...(from ? { $gte: from } : {}),
    ...(to ? { $lte: new Date(to.getTime() + 86400000 - 1) } : {}),
  };
  if (query.action) {
    if (!ACTIONS.includes(query.action)) throw new HttpError(400, 'Invalid history action.');
    filter.action = query.action;
  }
  const rx = query.search ? { $regex: escapeRegex(String(query.search).slice(0, 100)), $options: 'i' } : null;
  if (rx) filter.$or = [
    { 'actor.name': rx }, { 'actor.email': rx }, { ip: rx },
    { 'location.city': rx }, { 'location.region': rx }, { 'location.country': rx },
    { 'before.title': rx }, { 'after.title': rx }, { 'before.name': rx }, { 'after.name': rx },
    { 'before.entry.title': rx }, { 'after.entry.title': rx },
  ];
  return [
    { $unwind: '$history' },
    { $project: {
      _id: '$history._id', entryId: '$_id', entryType: '$type', action: '$history.action',
      occurredAt: '$history.occurredAt', actor: '$history.actor', ip: '$history.ip',
      location: '$history.location', userAgent: '$history.userAgent',
      before: '$history.before', after: '$history.after',
    } },
    { $unionWith: {
      coll: PlatformFinanceAudit.collection.name,
      pipeline: [{ $project: {
        _id: 1, entryId: '$entityId', entryType: '$entityType', action: 1, occurredAt: 1,
        actor: 1, ip: 1, location: 1, before: 1, after: 1,
      } }],
    } },
    { $match: filter },
  ];
}

export const listFinanceAudit = asyncHandler(async (req, res) => {
  const page = clamp(req.query.page, 1, 1000000), limit = clamp(req.query.limit, 20, 100);
  const pipeline = auditMatch(req.query);
  await PlatformFinanceAudit.init();
  const [items, countRows] = await Promise.all([
    PlatformFinance.aggregate([...pipeline, { $sort: { occurredAt: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit }]),
    PlatformFinance.aggregate([...pipeline, { $count: 'total' }]),
  ]);
  const total = countRows[0]?.total || 0;
  res.json({ success: true, data: { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
});

export const exportFinanceEntries = asyncHandler(async (req, res) => {
  const items = await PlatformFinance.find(buildFilters(req.query)).sort({ date: -1, createdAt: -1 }).populate('createdBy', 'name email').lean();
  sendCsv(res, 'income-expenses.csv', [
    ['date', 'Date'], ['type', 'Type'], ['title', 'Title'], ['category', 'Category'], ['amount', 'Amount (INR)'],
    ['counterparty', 'Vendor / customer'], ['counterpartyGstin', 'Counterparty GSTIN'], ['invoiceNumber', 'Invoice / bill number'],
    ['taxType', 'GST treatment'], ['taxRate', 'GST rate'], ['taxAmount', 'GST amount'],
    ['settlementAccount', 'Settlement account'], ['paymentMethod', 'Payment method'],
    ['reference', 'Reference'], ['description', 'Notes'],
    ['createdBy.name', 'Created by'], ['createdBy.email', 'Created by email'], ['createdAt', 'Created at'],
  ], items);
});

export const exportFinanceAudit = asyncHandler(async (req, res) => {
  await PlatformFinanceAudit.init();
  const items = await PlatformFinance.aggregate([...auditMatch(req.query), { $sort: { occurredAt: -1 } }]).allowDiskUse(true);
  sendCsv(res, 'finance-change-history.csv', [
    ['occurredAt', 'Changed at'], ['action', 'Action'], ['entryType', 'Entry type'], ['actor.name', 'Changed by'],
    ['actor.email', 'Account email'], ['ip', 'IP address'], ['location.city', 'City'],
    ['location.region', 'Region'], ['location.country', 'Country'], ['before.title', 'Previous title'],
    ['before.name', 'Previous name'], ['before.amount', 'Previous amount'], ['before.entry.title', 'Previous scheduled entry'],
    ['after.title', 'New title'], ['after.name', 'New name'], ['after.amount', 'New amount'], ['after.entry.title', 'New scheduled entry'],
  ], items);
});

function normalizeBudget(body = {}) {
  const name = String(body.name || '').trim(), category = String(body.category || '').trim();
  const period = String(body.period || '');
  const amount = Number(body.amount), notes = String(body.notes || '').trim();
  if (!name || name.length > 120) throw new HttpError(400, 'Budget name is required and must be 120 characters or fewer.');
  if (!category || category.length > 80) throw new HttpError(400, 'Budget category is required and must be 80 characters or fewer.');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new HttpError(400, 'Choose a valid budget month.');
  if (!Number.isFinite(amount) || amount <= 0 || amount > 999999999999) throw new HttpError(400, 'Enter a valid budget amount greater than zero.');
  if (notes.length > 500) throw new HttpError(400, 'Budget notes must be 500 characters or fewer.');
  return { name, category, categoryKey: category.toLocaleLowerCase(), period, amount: Math.round(amount * 100) / 100, notes };
}

function budgetSnapshot(budget) {
  return { name: budget.name, category: budget.category, period: budget.period, amount: budget.amount, notes: budget.notes || '' };
}

function validateFrequency(value) {
  if (!['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'].includes(value)) throw new HttpError(400, 'Choose a valid recurring frequency.');
  return value;
}

export function advanceDueDate(dateValue, frequency, anchorDay = new Date(dateValue).getUTCDate()) {
  const date = new Date(dateValue);
  const day = date.getUTCDate();
  if (frequency === 'WEEKLY') date.setUTCDate(day + 7);
  else {
    const months = frequency === 'MONTHLY' ? 1 : frequency === 'QUARTERLY' ? 3 : 12;
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + months);
    const finalDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(anchorDay, finalDay));
  }
  return date;
}

function recurringSnapshot(schedule) {
  return {
    entry: schedule.entry,
    frequency: schedule.frequency,
    nextDueDate: schedule.nextDueDate,
    anchorDay: schedule.anchorDay,
    endDate: schedule.endDate || null,
    isActive: schedule.isActive,
  };
}

function recurrenceActor(schedule) {
  return {
    userId: schedule.createdBy,
    name: `Scheduled by ${schedule.createdByName}`,
    email: schedule.createdByEmail || 'system',
    role: 'SYSTEM',
  };
}

function recurrenceHistory(schedule, entry, date) {
  return {
    action: 'CREATE',
    occurredAt: new Date(),
    actor: recurrenceActor(schedule),
    ip: '',
    location: { city: '', region: '', country: '' },
    userAgent: 'Recurring finance schedule',
    after: snapshot({ ...entry, date }),
  };
}

function normalizeCounterparty(body = {}) {
  const type = body.type;
  const name = String(body.name || '').trim();
  const gstin = String(body.gstin || '').trim().toUpperCase();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').trim();
  const notes = String(body.notes || '').trim();
  if (!['VENDOR', 'CUSTOMER', 'BOTH'].includes(type)) throw new HttpError(400, 'Choose Vendor, Customer, or Both.');
  if (!name || name.length > 150) throw new HttpError(400, 'Name is required and must be 150 characters or fewer.');
  if (gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(gstin)) throw new HttpError(400, 'Enter a valid 15-character GSTIN or leave it blank.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  if (email.length > 254 || phone.length > 40 || notes.length > 500) throw new HttpError(400, 'A contact field is longer than allowed.');
  return { type, name, gstin, email, phone, notes };
}

function counterpartySnapshot(contact) {
  return { type: contact.type, name: contact.name, gstin: contact.gstin || '', email: contact.email || '', phone: contact.phone || '', notes: contact.notes || '' };
}

export const listFinanceCounterparties = asyncHandler(async (_req, res) => {
  const items = await PlatformFinanceCounterparty.find({ isDeleted: false }).sort({ name: 1 }).lean();
  res.json({ success: true, data: { items } });
});

export const createFinanceCounterparty = asyncHandler(async (req, res) => {
  const values = normalizeCounterparty(req.body);
  const contact = await withAuditTransaction(async session => {
    const [created] = await PlatformFinanceCounterparty.create([{ ...values, createdBy: req.user._id, updatedBy: req.user._id }], { session });
    await recordAdminAudit(req, 'COUNTERPARTY', created._id, 'CREATE', null, counterpartySnapshot(created), session);
    return created;
  });
  res.status(201).json({ success: true, data: { item: contact } });
});

export const updateFinanceCounterparty = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Contact not found.');
  const existing = await PlatformFinanceCounterparty.findOne({ _id: req.params.id, isDeleted: false }).lean();
  if (!existing) throw new HttpError(404, 'Contact not found.');
  const values = normalizeCounterparty({ ...existing, ...req.body });
  const contact = await withAuditTransaction(async session => {
    const updated = await PlatformFinanceCounterparty.findOneAndUpdate(
      { _id: existing._id, isDeleted: false, updatedAt: existing.updatedAt },
      { $set: { ...values, updatedBy: req.user._id } },
      { new: true, runValidators: true, session },
    );
    if (!updated) throw new HttpError(409, 'This contact changed or was deleted by another user. Refresh and try again.');
    await recordAdminAudit(req, 'COUNTERPARTY', updated._id, 'UPDATE', counterpartySnapshot(existing), counterpartySnapshot(updated), session);
    return updated;
  });
  res.json({ success: true, data: { item: contact } });
});

export const deleteFinanceCounterparty = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Contact not found.');
  const existing = await PlatformFinanceCounterparty.findOne({ _id: req.params.id, isDeleted: false }).lean();
  if (!existing) throw new HttpError(404, 'Contact not found.');
  const contact = await withAuditTransaction(async session => {
    const deleted = await PlatformFinanceCounterparty.findOneAndUpdate(
      { _id: existing._id, isDeleted: false, updatedAt: existing.updatedAt },
      { $set: { isDeleted: true, updatedBy: req.user._id } },
      { new: true, session },
    );
    if (!deleted) throw new HttpError(409, 'This contact changed or was deleted by another user. Refresh and try again.');
    await recordAdminAudit(req, 'COUNTERPARTY', deleted._id, 'DELETE', counterpartySnapshot(existing), null, session);
    return deleted;
  });
  res.json({ success: true, message: 'Contact deleted and retained in the audit history.' });
});

export const listFinanceBudgets = asyncHandler(async (req, res) => {
  const period = req.query.period || new Date().toISOString().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new HttpError(400, 'Choose a valid budget month.');
  const budgets = await PlatformFinanceBudget.find({ period, isDeleted: false }).sort({ category: 1, name: 1 }).lean();
  const start = new Date(`${period}-01T00:00:00.000Z`);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  const filteredActuals = await PlatformFinance.aggregate([
    { $match: { isDeleted: false, type: 'EXPENSE', date: { $gte: start, $lt: end } } },
    { $group: { _id: { $toLower: '$category' }, amount: { $sum: '$amount' } } },
  ]);
  const actualByCategory = new Map(filteredActuals.map(row => [row._id, row.amount]));
  res.json({ success: true, data: {
    items: budgets.map(budget => {
      const actual = actualByCategory.get(budget.category.toLocaleLowerCase()) || 0;
      return { ...budget, actual, remaining: budget.amount - actual, utilization: budget.amount ? Math.round(actual / budget.amount * 10000) / 100 : 0 };
    }),
    totalBudget: budgets.reduce((sum, budget) => sum + budget.amount, 0),
    totalActual: [...actualByCategory.values()].reduce((sum, amount) => sum + amount, 0),
  } });
});

export const createFinanceBudget = asyncHandler(async (req, res) => {
  const values = normalizeBudget(req.body);
  let budget;
  try {
    budget = await withAuditTransaction(async session => {
      const [created] = await PlatformFinanceBudget.create([{ ...values, createdBy: req.user._id, updatedBy: req.user._id }], { session });
      await recordAdminAudit(req, 'BUDGET', created._id, 'CREATE', null, budgetSnapshot(created), session);
      return created;
    });
  }
  catch (error) { if (error.code === 11000) throw new HttpError(409, 'A budget already exists for this category and month. Edit it instead.'); throw error; }
  res.status(201).json({ success: true, data: { item: budget } });
});

export const updateFinanceBudget = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Budget not found.');
  const existing = await PlatformFinanceBudget.findOne({ _id: req.params.id, isDeleted: false }).lean();
  if (!existing) throw new HttpError(404, 'Budget not found.');
  const values = normalizeBudget({ ...existing, ...req.body });
  let budget;
  try {
    budget = await withAuditTransaction(async session => {
      const updated = await PlatformFinanceBudget.findOneAndUpdate(
        { _id: existing._id, isDeleted: false, updatedAt: existing.updatedAt },
        { $set: { ...values, updatedBy: req.user._id } },
        { new: true, runValidators: true, session },
      );
      if (!updated) throw new HttpError(409, 'This budget changed or was deleted by another user. Refresh and try again.');
      await recordAdminAudit(req, 'BUDGET', updated._id, 'UPDATE', budgetSnapshot(existing), budgetSnapshot(updated), session);
      return updated;
    });
  } catch (error) { if (error.code === 11000) throw new HttpError(409, 'A budget already exists for this category and month.'); throw error; }
  res.json({ success: true, data: { item: budget } });
});

export const deleteFinanceBudget = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Budget not found.');
  const existing = await PlatformFinanceBudget.findOne({ _id: req.params.id, isDeleted: false }).lean();
  if (!existing) throw new HttpError(404, 'Budget not found.');
  const deleted = await withAuditTransaction(async session => {
    const updated = await PlatformFinanceBudget.findOneAndUpdate(
      { _id: existing._id, isDeleted: false, updatedAt: existing.updatedAt },
      { $set: { isDeleted: true, updatedBy: req.user._id } },
      { new: true, session },
    );
    if (!updated) throw new HttpError(409, 'This budget changed or was deleted by another user. Refresh and try again.');
    await recordAdminAudit(req, 'BUDGET', updated._id, 'DELETE', budgetSnapshot(existing), null, session);
    return updated;
  });
  res.json({ success: true, message: 'Budget deleted and retained in the audit history.' });
});

export const listFinanceRecurring = asyncHandler(async (_req, res) => {
  const items = await PlatformFinanceRecurring.find().sort({ isActive: -1, nextDueDate: 1 }).populate('createdBy', 'name email').lean();
  res.json({ success: true, data: { items } });
});

export const createFinanceRecurring = asyncHandler(async (req, res) => {
  const nextDueDate = dateValue(String(req.body?.nextDueDate || ''), 'First due date');
  if (!nextDueDate) throw new HttpError(400, 'First due date is required.');
  const entry = normalizeInput({ ...req.body?.entry, date: String(req.body.nextDueDate) });
  const frequency = validateFrequency(req.body?.frequency);
  const endDate = dateValue(String(req.body?.endDate || ''), 'End date');
  if (endDate && endDate < nextDueDate) throw new HttpError(400, 'End date must be on or after the first due date.');
  const schedule = await withAuditTransaction(async session => {
    const [created] = await PlatformFinanceRecurring.create([{
      entry, frequency, nextDueDate, anchorDay: nextDueDate.getUTCDate(), endDate, createdBy: req.user._id, updatedBy: req.user._id,
      createdByName: req.user.name, createdByEmail: req.user.email,
    }], { session });
    await recordAdminAudit(req, 'RECURRING', created._id, 'CREATE', null, recurringSnapshot(created), session);
    return created;
  });
  res.status(201).json({ success: true, data: { item: schedule } });
});

export const updateFinanceRecurring = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Recurring schedule not found.');
  const existing = await PlatformFinanceRecurring.findById(req.params.id).lean();
  if (!existing) throw new HttpError(404, 'Recurring schedule not found.');
  const input = { ...existing, ...req.body };
  const dueDateInput = input.nextDueDate instanceof Date ? input.nextDueDate.toISOString().slice(0, 10) : String(input.nextDueDate || '');
  const endDateInput = input.endDate instanceof Date ? input.endDate.toISOString().slice(0, 10) : String(input.endDate || '');
  const nextDueDate = dateValue(dueDateInput, 'Next due date');
  if (!nextDueDate) throw new HttpError(400, 'Next due date is required.');
  const entry = normalizeInput({ ...existing.entry, ...req.body?.entry, date: dueDateInput });
  const frequency = validateFrequency(input.frequency);
  const endDate = dateValue(endDateInput, 'End date');
  if (endDate && endDate < nextDueDate) throw new HttpError(400, 'End date must be on or after the next due date.');
  const anchorDay = req.body.anchorDay != null ? Number(req.body.anchorDay) : req.body.nextDueDate ? nextDueDate.getUTCDate() : existing.anchorDay;
  if (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) throw new HttpError(400, 'Monthly anchor day must be between 1 and 31.');
  const values = { entry, frequency, nextDueDate, anchorDay, endDate, isActive: input.isActive !== false };
  const schedule = await withAuditTransaction(async session => {
    const updated = await PlatformFinanceRecurring.findOneAndUpdate(
      { _id: existing._id, updatedAt: existing.updatedAt },
      { $set: { ...values, updatedBy: req.user._id } },
      { new: true, runValidators: true, session },
    );
    if (!updated) throw new HttpError(409, 'This recurring schedule changed while you were editing it. Refresh and try again.');
    await recordAdminAudit(req, 'RECURRING', updated._id, 'UPDATE', recurringSnapshot(existing), recurringSnapshot(updated), session);
    return updated;
  });
  res.json({ success: true, data: { item: schedule } });
});

export const deleteFinanceRecurring = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Recurring schedule not found.');
  const existing = await PlatformFinanceRecurring.findById(req.params.id).lean();
  if (!existing) throw new HttpError(404, 'Recurring schedule not found.');
  const schedule = await withAuditTransaction(async session => {
    const updated = await PlatformFinanceRecurring.findOneAndUpdate(
      { _id: existing._id, updatedAt: existing.updatedAt },
      { $set: { isActive: false, updatedBy: req.user._id } },
      { new: true, session },
    );
    if (!updated) throw new HttpError(409, 'This recurring schedule changed while you were editing it. Refresh and try again.');
    await recordAdminAudit(req, 'RECURRING', updated._id, 'DELETE', recurringSnapshot(existing), recurringSnapshot(updated), session);
    return updated;
  });
  res.json({ success: true, message: 'Recurring schedule paused; its history and generated entries are retained.' });
});

export async function processDueFinanceRecurring() {
  const now = new Date();
  const dueSchedules = await PlatformFinanceRecurring.find({ isActive: true, nextDueDate: { $lte: now } }).sort({ nextDueDate: 1 }).limit(100).lean();
  let created = 0;
  for (const schedule of dueSchedules) {
    const dueDate = new Date(schedule.nextDueDate);
    const recurrenceKey = `${schedule._id}:${dueDate.toISOString().slice(0, 10)}`;
    const values = normalizeInput({ ...schedule.entry, date: dueDate.toISOString().slice(0, 10) });
    try {
      await PlatformFinance.create({
        ...values, createdBy: schedule.createdBy, updatedBy: schedule.createdBy, recurringKey: recurrenceKey,
        history: [recurrenceHistory(schedule, values, dueDate)],
        journalHistory: [journalEvent('POST', { ...values, date: dueDate }, journalLines(values))],
      });
      created += 1;
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
    const nextDueDate = advanceDueDate(dueDate, schedule.frequency, schedule.anchorDay);
    const isActive = !schedule.endDate || nextDueDate <= new Date(schedule.endDate);
    await PlatformFinanceRecurring.updateOne(
      { _id: schedule._id, isActive: true, nextDueDate: schedule.nextDueDate },
      { $set: { nextDueDate, isActive, lastGeneratedAt: now } },
    );
  }
  return { processed: dueSchedules.length, created };
}

export const runDueFinanceRecurring = asyncHandler(async (_req, res) => {
  const result = await processDueFinanceRecurring();
  res.json({ success: true, data: result });
});

export const financeReportSummary = asyncHandler(async (req, res) => {
  const filter = buildFilters(req.query);
  const [categorySummary, partnerSummary, gstSummary] = await Promise.all([
    PlatformFinance.aggregate([
      { $match: filter },
      { $group: { _id: { type: '$type', category: '$category' }, total: { $sum: '$amount' }, tax: { $sum: '$taxAmount' }, count: { $sum: 1 } } },
      { $sort: { '_id.type': 1, total: -1 } },
    ]),
    PlatformFinance.aggregate([
      { $match: filter },
      { $group: { _id: { userId: '$createdBy', type: '$type' }, total: { $sum: '$amount' }, entries: { $sum: 1 } } },
      { $lookup: { from: User.collection.name, localField: '_id.userId', foreignField: '_id', as: 'user' } },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      { $project: { _id: 0, userId: '$_id.userId', type: '$_id.type', partner: { $ifNull: ['$user.name', 'Former user'] }, email: { $ifNull: ['$user.email', ''] }, total: 1, entries: 1 } },
      { $sort: { total: -1 } },
    ]),
    PlatformFinance.aggregate([
      { $match: { ...filter, taxAmount: { $gt: 0 } } },
      { $group: { _id: { type: '$type', treatment: '$taxType' }, taxableAmount: { $sum: { $subtract: ['$amount', '$taxAmount'] } }, taxAmount: { $sum: '$taxAmount' }, entries: { $sum: 1 } } },
      { $sort: { '_id.type': 1, '_id.treatment': 1 } },
    ]),
  ]);
  const gst = gstSummary.reduce((summary, row) => {
    if (row._id.type === 'INCOME') summary.outputTax += row.taxAmount;
    else summary.inputCredit += row.taxAmount;
    return summary;
  }, { outputTax: 0, inputCredit: 0 });
  res.json({ success: true, data: {
    categorySummary: categorySummary.map(row => ({ type: row._id.type, category: row._id.category, total: row.total, tax: row.tax, count: row.count })),
    partnerSummary,
    gstSummary: gstSummary.map(row => ({ type: row._id.type, treatment: row._id.treatment, taxableAmount: row.taxableAmount, taxAmount: row.taxAmount, entries: row.entries })),
    gstTotals: { ...gst, estimatedNetPayable: gst.outputTax - gst.inputCredit },
  } });
});

async function backfillLegacyJournals() {
  const missingJournal = { $or: [{ journalHistory: { $size: 0 } }, { journalHistory: { $exists: false } }] };
  const legacy = await PlatformFinance.find(missingJournal).limit(500).lean();
  for (const entry of legacy) {
    const lines = journalLines(entry);
    const events = [journalEvent('POST', entry, lines)];
    if (entry.isDeleted) events.push(journalEvent('REVERSAL', entry, lines));
    await PlatformFinance.updateOne({ _id: entry._id, ...missingJournal }, { $set: { journalHistory: events } });
  }
}

export const financeTrialBalance = asyncHandler(async (req, res) => {
  await backfillLegacyJournals();
  const from = dateValue(req.query.from, 'From date'), to = dateValue(req.query.to, 'To date');
  if (from && to && from > to) throw new HttpError(400, 'From date must be on or before the To date.');
  const dateFilter = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: new Date(to.getTime() + 86400000 - 1) } : {}) };
  const pipeline = [
    { $unwind: '$journalHistory' },
    ...(Object.keys(dateFilter).length ? [{ $match: { 'journalHistory.date': dateFilter } }] : []),
    { $unwind: '$journalHistory.lines' },
    { $group: {
      _id: '$journalHistory.lines.accountCode',
      account: { $first: '$journalHistory.lines.accountName' },
      debit: { $sum: '$journalHistory.lines.debit' },
      credit: { $sum: '$journalHistory.lines.credit' },
    } },
    { $project: { _id: 0, code: '$_id', account: 1, debit: 1, credit: 1, balance: { $subtract: ['$debit', '$credit'] } } },
    { $sort: { code: 1 } },
  ];
  const accounts = await PlatformFinance.aggregate(pipeline);
  const debit = accounts.reduce((sum, row) => sum + row.debit, 0);
  const credit = accounts.reduce((sum, row) => sum + row.credit, 0);
  res.json({ success: true, data: { accounts, totals: { debit, credit, balanced: Math.abs(debit - credit) < 0.01 } } });
});
