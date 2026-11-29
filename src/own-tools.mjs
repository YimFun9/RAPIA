// Definitions of the relay's own rapia_* tools: names and input schemas here, descriptions in the catalogs (tools.*).
import { tl, lang } from './i18n/index.mjs';

export const LOG_LIMIT_MAX = 200;

const noInput = { type: 'object', properties: {}, additionalProperties: false };

/** The own tools with descriptions in language l. Names and schemas do not depend on the language. */
export function ownTools(l = lang()) {
  const d = (key) => tl(l, 'tools.' + key);
  return [
    {
      name: 'rapia_systems',
      description: d('rapia_systems'),
      inputSchema: noInput,
    },
    {
      name: 'rapia_connect',
      description: d('rapia_connect'),
      inputSchema: {
        type: 'object',
        properties: { system: { type: 'string', description: d('rapia_connect_system') } },
        required: ['system'],
      },
    },
    {
      name: 'rapia_disconnect',
      description: d('rapia_disconnect'),
      inputSchema: noInput,
    },
    {
      name: 'rapia_status',
      description: d('rapia_status'),
      inputSchema: noInput,
    },
    {
      name: 'rapia_system_save',
      description: d('rapia_system_save'),
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: d('rapia_system_save_name') },
          customer: { type: 'string', description: d('rapia_system_save_customer') },
          env: { type: 'string', enum: ['dev', 'qa', 'prd'], description: d('rapia_system_save_env') },
          url: { type: 'string', description: d('rapia_system_save_url') },
          client: { type: 'string', description: d('rapia_system_save_client') },
          sid: { type: 'string', description: d('rapia_system_save_sid') },
          language: { type: 'string', description: d('rapia_system_save_language') },
          auth: { type: 'string', enum: ['saml', 'cookie'], description: d('rapia_system_save_auth') },
          user: { type: 'string', description: d('rapia_system_save_user') },
          sapUser: { type: 'string', description: d('rapia_system_save_sapUser') },
          transportTarget: { type: 'string', description: d('rapia_system_save_transportTarget') },
          softwareComponent: { type: 'string', description: d('rapia_system_save_softwareComponent') },
        },
        required: ['name'],
      },
    },
    {
      name: 'rapia_log',
      description: d('rapia_log'),
      inputSchema: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['session', 'today', 'all'], description: d('rapia_log_scope') },
          system: { type: 'string', description: d('rapia_log_system') },
          errorsOnly: { type: 'boolean', description: d('rapia_log_errorsOnly') },
          writesOnly: { type: 'boolean', description: d('rapia_log_writesOnly') },
          limit: { type: 'integer', minimum: 1, maximum: LOG_LIMIT_MAX, description: d('rapia_log_limit') },
        },
      },
    },
    {
      name: 'rapia_cts_create',
      description: d('rapia_cts_create'),
      inputSchema: {
        type: 'object',
        properties: {
          description: { type: 'string', description: d('rapia_cts_create_description') },
          package: { type: 'string', description: d('rapia_cts_create_package') },
          target: { type: 'string', description: d('rapia_cts_create_target') },
          local: { type: 'boolean', description: d('rapia_cts_create_local') },
        },
        required: ['description', 'package'],
      },
    },
    {
      name: 'rapia_read_other',
      description: d('rapia_read_other'),
      inputSchema: {
        type: 'object',
        properties: {
          system: { type: 'string', description: d('rapia_read_other_system') },
          tool: { type: 'string', description: d('rapia_read_other_tool') },
          arguments: { type: 'object', description: d('rapia_read_other_arguments') },
          reason: { type: 'string', description: d('rapia_read_other_reason') },
        },
        required: ['system', 'tool', 'reason'],
      },
    },
    {
      name: 'rapia_vsp',
      description: d('rapia_vsp'),
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['status', 'install', 'update', 'rollback'], description: d('rapia_vsp_action') },
        },
        required: ['action'],
      },
    },
    {
      name: 'rapia_ui_language',
      description: d('rapia_ui_language'),
      inputSchema: {
        type: 'object',
        properties: { language: { type: 'string', description: d('rapia_ui_language_language') } },
        required: ['language'],
      },
    },
    {
      name: 'rapia_setup_status',
      description: d('rapia_setup_status'),
      inputSchema: noInput,
    },
    {
      name: 'rapia_app_find',
      description: d('rapia_app_find'),
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string', description: d('rapia_app_find_root') },
          query: { type: 'string', description: d('rapia_app_find_query') },
        },
        required: ['root'],
      },
    },
    {
      name: 'rapia_wiki_find',
      description: d('rapia_wiki_find'),
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string', description: d('rapia_wiki_find_root') },
          customer: { type: 'string', description: d('rapia_wiki_find_customer') },
          query: { type: 'string', description: d('rapia_wiki_find_query') },
        },
        required: ['root'],
      },
    },
    {
      name: 'rapia_app_create',
      description: d('rapia_app_create'),
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string', description: d('rapia_app_create_root') },
          customer: { type: 'string', description: d('rapia_app_create_customer') },
          name: { type: 'string', description: d('rapia_app_create_name') },
          programIds: { type: 'array', items: { type: 'string' }, description: d('rapia_app_create_programIds') },
          package: { type: 'string', description: d('rapia_app_create_package') },
        },
        required: ['root', 'customer', 'name', 'programIds'],
      },
    },
    {
      name: 'rapia_app_history',
      description: d('rapia_app_history'),
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string', description: d('rapia_app_history_root') },
          folder: { type: 'string', description: d('rapia_app_history_folder') },
          date: { type: 'string', description: d('rapia_app_history_date') },
          title: { type: 'string', description: d('rapia_app_history_title') },
          what: { type: 'string', description: d('rapia_app_history_what') },
          why: { type: 'string', description: d('rapia_app_history_why') },
          transport: { type: 'string', description: d('rapia_app_history_transport') },
          objects: { type: 'array', items: { type: 'string' }, description: d('rapia_app_history_objects') },
        },
        required: ['root', 'folder', 'title', 'what', 'why'],
      },
    },
    {
      name: 'rapia_app_file',
      description: d('rapia_app_file'),
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string', description: d('rapia_app_file_root') },
          folder: { type: 'string', description: d('rapia_app_file_folder') },
          source: { type: 'string', description: d('rapia_app_file_source') },
          env: { type: 'string', enum: ['dev', 'qa', 'prd'], description: d('rapia_app_file_env') },
          content: { type: 'string', description: d('rapia_app_file_content') },
          date: { type: 'string', description: d('rapia_app_file_date') },
          customer: { type: 'string', description: d('rapia_app_file_customer') },
        },
        required: ['root', 'folder', 'source', 'env', 'content'],
      },
    },
    {
      name: 'rapia_work_app',
      description: d('rapia_work_app'),
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string', description: d('rapia_work_app_root') },
          folder: { type: 'string', description: d('rapia_work_app_folder') },
          none: { type: 'boolean', description: d('rapia_work_app_none') },
        },
      },
    },
    {
      name: 'rapia_work_cts',
      description: d('rapia_work_cts'),
      inputSchema: {
        type: 'object',
        properties: {
          transport: { type: 'string', description: d('rapia_work_cts_transport') },
        },
        required: ['transport'],
      },
    },
    {
      name: 'rapia_work_names',
      description: d('rapia_work_names'),
      inputSchema: {
        type: 'object',
        properties: {
          names: {
            type: 'array',
            description: d('rapia_work_names_names'),
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: d('rapia_work_names_name') },
                type: { type: 'string', description: d('rapia_work_names_type') },
              },
              required: ['name', 'type'],
            },
          },
        },
        required: ['names'],
      },
    },
  ];
}

export const OWN_TOOLS = ownTools('ko');
export const OWN_NAMES = new Set(OWN_TOOLS.map((t) => t.name));

