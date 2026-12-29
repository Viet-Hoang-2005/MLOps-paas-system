export type ResourceId = string;

export interface NamedResource {
  id: ResourceId;
  display_name: string;
  is_default_name: boolean;
}

export interface RenameResourcePayload {
  display_name: string | null;
}
