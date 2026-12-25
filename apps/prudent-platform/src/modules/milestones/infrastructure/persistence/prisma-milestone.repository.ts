import { Injectable } from '@nestjs/common';
import type { Tx } from '@ark-prudent/database';
import { Milestone, type MilestoneSnapshot, type TransactionTerms } from '../../domain/model';
import type { IMilestoneRepository } from '../../domain/repositories';
import type { MilestoneId } from '../../domain/value-objects';

type Row = Omit<MilestoneSnapshot, 'targetAmount'> & { targetAmount: string | null };

@Injectable()
export class PrismaMilestoneRepository implements IMilestoneRepository {
  async findByIdForUpdate(id: MilestoneId, tx: Tx): Promise<Milestone | null> {
    const [row] = await tx.$queryRaw<Row[]>`
      SELECT id::text AS id, tenant_id::text AS "tenantId", transaction_id::text AS "transactionId", kind, title,
             description, to_char(due_date, 'YYYY-MM-DD') AS "dueDate",
             trim_scale(target_volume)::text AS "targetVolume", target_amount_kobo::text AS "targetAmount", status,
             achieved_by_report_id::text AS "achievedByReportId", achieved_by_user_id::text AS "achievedByUserId",
             achieved_at AS "achievedAt", achievement_note AS "achievementNote",
             cancelled_by_user_id::text AS "cancelledByUserId", cancelled_at AS "cancelledAt",
             cancel_reason AS "cancelReason", created_by_user_id::text AS "createdByUserId",
             created_at AS "createdAt", updated_at AS "updatedAt"
        FROM milestones WHERE id = ${id.value}::uuid FOR UPDATE`;
    if (!row) return null;
    return Milestone.fromPersistence({
      ...row,
      targetAmount: row.targetAmount === null ? null : BigInt(row.targetAmount),
    });
  }

  async createInTransaction(m: Milestone, tx: Tx): Promise<void> {
    const s = m.toSnapshot();
    await tx.$executeRaw`
      INSERT INTO milestones (id, tenant_id, transaction_id, kind, title, description, due_date, target_volume,
        target_amount_kobo, status, created_by_user_id, created_at, updated_at)
      VALUES (${s.id}::uuid, ${s.tenantId}::uuid, ${s.transactionId}::uuid, ${s.kind}, ${s.title}, ${s.description},
        ${s.dueDate}::date, ${s.targetVolume}::numeric, ${s.targetAmount}, ${s.status}, ${s.createdByUserId}::uuid,
        ${s.createdAt}, ${s.updatedAt})`;
  }

  async saveInTransaction(m: Milestone, tx: Tx): Promise<void> {
    const s = m.toSnapshot();
    await tx.$executeRaw`
      UPDATE milestones
         SET title = ${s.title}, description = ${s.description}, due_date = ${s.dueDate}::date,
             target_volume = ${s.targetVolume}::numeric, target_amount_kobo = ${s.targetAmount}, status = ${s.status},
             achieved_by_report_id = ${s.achievedByReportId}::uuid, achieved_by_user_id = ${s.achievedByUserId}::uuid,
             achieved_at = ${s.achievedAt}, achievement_note = ${s.achievementNote},
             cancelled_by_user_id = ${s.cancelledByUserId}::uuid, cancelled_at = ${s.cancelledAt},
             cancel_reason = ${s.cancelReason}, updated_at = ${s.updatedAt}
       WHERE id = ${s.id}::uuid`;
  }

  async findTerms(transactionId: string, tx: Tx): Promise<TransactionTerms | null> {
    const [row] = await tx.$queryRaw<{ startDate: string; maturityDate: string; capital: string }[]>`
      SELECT to_char(start_date, 'YYYY-MM-DD') AS "startDate", to_char(maturity_date, 'YYYY-MM-DD') AS "maturityDate",
             capital_deployed_kobo::text AS capital
        FROM transactions WHERE id = ${transactionId}::uuid`;
    return row
      ? { startDate: row.startDate, maturityDate: row.maturityDate, capitalDeployed: BigInt(row.capital) }
      : null;
  }
}
