/**
 * Erreur métier renvoyée au client avec un code HTTP. À lancer (throw) plutôt
 * que d'envoyer la réponse dans une transaction : la réponse ne part alors
 * qu'après la validation (commit) ou l'annulation de la transaction.
 */
export class HttpError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    public details?: Record<string, unknown>,
  ) {
    super(code);
  }
}
