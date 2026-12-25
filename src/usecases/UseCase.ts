/** Base dos casos de uso: as dependências entram no construtor, e `execute` recebe a entrada. */
export abstract class UseCase<I, O> {
  abstract execute(input: I): Promise<O>;
}
