import type { ColumnDef } from "@tanstack/react-table";
import { Code2, Table as TableIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/components/ui/Button";
import { CodeBlock } from "@/shared/components/viewers/CodeBlock";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import { Table } from "@/shared/components/data-display/Table";
import { AttributeCardShell } from "./AttributeCardShell";

export interface ParsedSchemaField {
  name: string;
  type: string;
  required?: boolean;
  description?: string;
}

function parseSchemaToFields(schema: unknown): ParsedSchemaField[] | null {
  if (!schema) return null;

  if (Array.isArray(schema)) {
    const fields: ParsedSchemaField[] = [];
    for (const item of schema) {
      if (typeof item === "object" && item !== null) {
        const obj = item as Record<string, unknown>;
        const name = String(obj.name ?? obj.column ?? obj.feature ?? "");
        const type = String(obj.type ?? obj.dtype ?? "unknown");
        if (name) {
          fields.push({
            name,
            type,
            required:
              typeof obj.required === "boolean" ? obj.required : undefined,
            description:
              typeof obj.description === "string" ? obj.description : undefined,
          });
        }
      } else if (typeof item === "string") {
        fields.push({ name: item, type: "any" });
      }
    }
    return fields.length > 0 ? fields : null;
  }

  if (typeof schema === "object" && schema !== null) {
    const obj = schema as Record<string, unknown>;

    if (
      obj.properties &&
      typeof obj.properties === "object" &&
      obj.properties !== null
    ) {
      const props = obj.properties as Record<string, unknown>;
      const requiredSet = new Set(
        Array.isArray(obj.required) ? (obj.required as string[]) : [],
      );
      const fields: ParsedSchemaField[] = [];
      for (const [key, propVal] of Object.entries(props)) {
        if (typeof propVal === "object" && propVal !== null) {
          const p = propVal as Record<string, unknown>;
          fields.push({
            name: key,
            type: String(p.type ?? "any"),
            required: requiredSet.has(key),
            description:
              typeof p.description === "string" ? p.description : undefined,
          });
        } else {
          fields.push({
            name: key,
            type: String(propVal),
            required: requiredSet.has(key),
          });
        }
      }
      return fields.length > 0 ? fields : null;
    }

    if (Array.isArray(obj.columns)) {
      return parseSchemaToFields(obj.columns);
    }

    const entries = Object.entries(obj);
    if (
      entries.length > 0 &&
      entries.every(([, v]) => typeof v === "string" || typeof v === "number")
    ) {
      return entries.map(([name, type]) => ({
        name,
        type: String(type),
      }));
    }
  }

  return null;
}

export interface InputSchemaCardProps {
  inputSchema?: { filename?: string; schema?: unknown } | null;
  filename?: string;
  onRequestRemove?: () => void;
  emptyState?: ReactNode;
  className?: string;
}

export function InputSchemaCard({
  inputSchema,
  filename,
  onRequestRemove,
  emptyState = null,
  className,
}: InputSchemaCardProps) {
  const { t } = useTranslation("common");
  const [schemaRawView, setSchemaRawView] = useState(false);

  const parsedSchemaFields = useMemo(
    () => parseSchemaToFields(inputSchema?.schema),
    [inputSchema],
  );

  const columns = useMemo<ColumnDef<ParsedSchemaField>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("modelAttributes.schemaField"),
        cell: ({ row }) => (
          <span className="font-mono text-style-caption text-color-foreground">
            {row.original.name}
          </span>
        ),
      },
      {
        accessorKey: "type",
        header: t("modelAttributes.schemaType"),
        cell: ({ row }) => (
          <span className="font-mono text-style-caption text-color-muted-foreground">
            {row.original.type}
          </span>
        ),
      },
      {
        accessorKey: "required",
        header: t("modelAttributes.schemaRequired"),
        cell: ({ row }) => (
          <span className="text-style-caption text-color-muted-foreground">
            {row.original.required ? t("modelAttributes.schemaRequired") : "—"}
          </span>
        ),
      },
      {
        accessorKey: "description",
        header: t("modelAttributes.schemaDescription"),
        cell: ({ row }) => (
          <span className="text-style-caption text-color-muted-foreground">
            {row.original.description ?? "—"}
          </span>
        ),
      },
    ],
    [t],
  );

  if (!inputSchema?.schema) {
    return <>{emptyState}</>;
  }

  const effectiveFilename = filename || inputSchema.filename;
  const serializedSchema = JSON.stringify(inputSchema.schema, null, 2);

  return (
    <AttributeCardShell
      icon={<TableIcon className="h-5 w-5 text-color-primary" />}
      title={t("modelAttributes.inputSchemaTitle")}
      filename={effectiveFilename}
      extraActions={
        <>
          {Boolean(parsedSchemaFields) && (
            <Button
              variant="outline"
              size="sm"
              icon={
                schemaRawView ? (
                  <TableIcon className="h-3.5 w-3.5" />
                ) : (
                  <Code2 className="h-3.5 w-3.5" />
                )
              }
              aria-label={
                schemaRawView
                  ? t("modelAttributes.inputSchemaTitle")
                  : t("modelAttributes.viewRawJson")
              }
              onClick={() => setSchemaRawView(!schemaRawView)}
            >
              {schemaRawView
                ? t("modelAttributes.inputSchemaTitle")
                : t("modelAttributes.viewRawJson")}
            </Button>
          )}
          <CopyButton
            value={serializedSchema}
            variant="outline"
            size="sm"
            label={t("modelAttributes.copySchema")}
            toastMessage={t("modelAttributes.schemaCopied")}
          />
        </>
      }
      onRequestRemove={onRequestRemove}
      removeLabel={t("modelAttributes.removeAttribute")}
      className={className}
    >
      {!schemaRawView && parsedSchemaFields ? (
        <Table
          data={parsedSchemaFields}
          columns={columns}
          getRowId={(field) => field.name}
        />
      ) : (
        <CodeBlock>{serializedSchema}</CodeBlock>
      )}
    </AttributeCardShell>
  );
}
