/**
 * One application operation (ADR-029): a command that changes state or a query that reads it.
 * Controllers call `execute` and nothing else; a handler owns the transaction, the authorisation
 * that depends on persisted state, the aggregate calls, and the audit entries.
 */
export interface IUseCase<TInput, TOutput> {
  execute(input: TInput): Promise<TOutput>;
}
