import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/**
 * Generates JSON Schemas for the API's response types (the `…Dto` interfaces in
 * packages/shared) from their TypeScript declarations, for the app API's OpenAPI document.
 * The result is committed, so the server never needs the TypeScript compiler; a test fails
 * when it's out of date.
 *
 *   npm run docs:types -w @heron/api
 */
export const OUTPUT = fileURLToPath(
  new URL('../modules/docs/dtoSchemas.generated.ts', import.meta.url),
);
const SHARED_INDEX = fileURLToPath(
  new URL('../../../../packages/shared/src/index.ts', import.meta.url),
);

/** The response types the routes send, plus the shapes they contain. */
export const ROOT_TYPES = [
  'MeDto',
  'UserDto',
  'CustomerDto',
  'ProductDto',
  'StockMovementDto',
  'ReturnDto',
  'ReturnSummaryDto',
  'HistoryEntryDto',
  'RuleDto',
  'ApiKeyDto',
  'ApiKeyCreatedDto',
  'WebhookDto',
  'WebhookSecretDto',
  'WebhookDeliveryDto',
  'OrgSettingsDto',
  'AuditPageDto',
  'AuditActorOptionDto',
  'ReportsDto',
  'ExportDto',
  'ProcessingFailureDto',
  'RulePreviewDto',
  'Address',
];

type Schema = Record<string, unknown>;

export function generateDtoSchemas(): Record<string, Schema> {
  const program = ts.createProgram([SHARED_INDEX], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    noEmit: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(SHARED_INDEX);
  if (!source) throw new Error(`Can't read ${SHARED_INDEX}`);
  const moduleSymbol = checker.getSymbolAtLocation(source)!;
  const exported = new Map(
    checker.getExportsOfModule(moduleSymbol).map((s) => [s.name, s] as const),
  );

  const schemas: Record<string, Schema> = {};
  const pending: string[] = [];
  const named = new Map<ts.Type, string>();

  /** A non-generic interface or type alias exported by the shared package. */
  const nameOf = (type: ts.Type): string | undefined => {
    if (named.has(type)) return named.get(type);
    const symbol = type.aliasSymbol ?? type.getSymbol();
    if (!symbol || type.aliasTypeArguments?.length) return undefined;
    const name = symbol.name;
    const target = exported.get(name);
    if (!target) return undefined;
    const resolved =
      target.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(target) : target;
    if (checker.getDeclaredTypeOfSymbol(resolved) !== type) return undefined;
    if (!(resolved.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias))) return undefined;
    return name;
  };

  const describe = (symbol: ts.Symbol): string | undefined => {
    const text = ts
      .displayPartsToString(symbol.getDocumentationComment(checker))
      .replace(/\r\n/g, '\n')
      .trim();
    return text || undefined;
  };

  const toSchema = (type: ts.Type, allowRef = true): Schema => {
    const name = allowRef ? nameOf(type) : undefined;
    if (name && type.flags & ts.TypeFlags.Object) {
      if (!schemas[name] && !pending.includes(name)) pending.push(name);
      return { $ref: `#/components/schemas/${name}` };
    }
    const f = type.flags;
    if (f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return {};
    if (f & ts.TypeFlags.Null) return { type: 'null' };
    if (f & ts.TypeFlags.String) return { type: 'string' };
    if (f & ts.TypeFlags.Number) return { type: 'number' };
    if (f & ts.TypeFlags.Boolean) return { type: 'boolean' };
    if (f & ts.TypeFlags.StringLiteral) return { const: (type as ts.StringLiteralType).value };
    if (f & ts.TypeFlags.NumberLiteral) return { const: (type as ts.NumberLiteralType).value };
    if (f & ts.TypeFlags.BooleanLiteral) return { const: checker.typeToString(type) === 'true' };

    if (type.isUnion()) {
      const parts = type.types.filter((t) => !(t.flags & ts.TypeFlags.Undefined));
      // `boolean` is `true | false` underneath.
      const bools = parts.filter((t) => t.flags & ts.TypeFlags.BooleanLiteral);
      const rest = parts.filter((t) => !(t.flags & ts.TypeFlags.BooleanLiteral));
      const nullable = rest.some((t) => t.flags & ts.TypeFlags.Null);
      const others = rest.filter((t) => !(t.flags & ts.TypeFlags.Null));
      const options: Schema[] = [];
      if (others.length && others.every((t) => t.flags & ts.TypeFlags.StringLiteral)) {
        options.push({
          type: 'string',
          enum: others.map((t) => (t as ts.StringLiteralType).value),
        });
      } else {
        options.push(...others.map((t) => toSchema(t)));
      }
      if (bools.length === 2) options.push({ type: 'boolean' });
      else options.push(...bools.map((t) => toSchema(t)));
      if (nullable) options.push({ type: 'null' });
      if (options.length === 1) return options[0]!;
      // ['string', 'null'] rather than anyOf, when every option is a plain type.
      const plain = options.every((o) => Object.keys(o).length === 1 && typeof o.type === 'string');
      if (plain) return { type: options.map((o) => o.type) };
      if (nullable && options.length === 2 && options[0]!.enum) {
        return {
          ...options[0],
          type: ['string', 'null'],
          enum: [...(options[0]!.enum as string[]), null],
        };
      }
      return { anyOf: options };
    }

    if (checker.isArrayType(type)) {
      const [item] = checker.getTypeArguments(type as ts.TypeReference);
      return { type: 'array', items: item ? toSchema(item) : {} };
    }
    if (checker.isTupleType(type)) {
      const items = checker.getTypeArguments(type as ts.TypeReference).map((t) => toSchema(t));
      return { type: 'array', prefixItems: items, minItems: items.length };
    }

    if (f & ts.TypeFlags.Object || type.isIntersection()) {
      const properties: Record<string, Schema> = {};
      const required: string[] = [];
      for (const prop of checker.getPropertiesOfType(type)) {
        const decl = prop.valueDeclaration ?? prop.declarations?.[0];
        const propType = decl
          ? checker.getTypeOfSymbolAtLocation(prop, decl)
          : checker.getTypeOfSymbol(prop);
        const schema = toSchema(propType);
        const text = describe(prop);
        properties[prop.name] = text ? { ...schema, description: text } : schema;
        if (!(prop.flags & ts.SymbolFlags.Optional)) required.push(prop.name);
      }
      const index = checker.getIndexInfoOfType(type, ts.IndexKind.String);
      const schema: Schema = { type: 'object', properties };
      if (required.length) schema.required = required;
      if (index) schema.additionalProperties = toSchema(index.type);
      else if (Object.keys(properties).length) schema.additionalProperties = false;
      return schema;
    }
    return {};
  };

  for (const name of ROOT_TYPES) pending.push(name);
  while (pending.length) {
    const name = pending.shift()!;
    if (schemas[name]) continue;
    const symbol = exported.get(name);
    if (!symbol) throw new Error(`${name} isn't exported by @heron/shared`);
    const resolved =
      symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    const type = checker.getDeclaredTypeOfSymbol(resolved);
    named.set(type, name);
    schemas[name] = {}; // placeholder: stops recursion through self-references
    const schema = toSchema(type, false);
    const text = describe(resolved);
    schemas[name] = text ? { description: text, ...schema } : schema;
  }
  return Object.fromEntries(Object.entries(schemas).sort(([a], [b]) => a.localeCompare(b)));
}

export function renderDtoSchemas(schemas: Record<string, Schema>): string {
  return `// Generated by \`npm run docs:types -w @heron/api\` from the response types in
// packages/shared. Don't edit by hand.
export const DTO_SCHEMAS: Record<string, Record<string, unknown>> = ${JSON.stringify(schemas, null, 2)};
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const schemas = generateDtoSchemas();
  writeFileSync(OUTPUT, renderDtoSchemas(schemas));
  console.log(`Wrote ${Object.keys(schemas).length} schemas to ${OUTPUT}`);
}
