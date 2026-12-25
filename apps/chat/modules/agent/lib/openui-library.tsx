"use client";

import {
  Button as MantineButton,
  Card as MantineCard,
  Group,
  Select as MantineSelect,
  Stack as MantineStack,
  Table as MantineTable,
  Text as MantineText,
  TextInput,
  Title as MantineTitle,
} from "@mantine/core";
import {
  action,
  createLibrary,
  defineComponent,
  FormNameContext,
  useFormName,
  useStateField,
  useTriggerAction,
} from "@openuidev/react-lang";
import { z } from "zod/v4";

const Title = defineComponent({
  name: "Title",
  description: "A short heading.",
  props: z.object({
    text: z.string().min(1),
  }),
  component: ({ props }) => <MantineTitle order={3}>{props.text}</MantineTitle>,
});

const Text = defineComponent({
  name: "Text",
  description: "A paragraph of plain text.",
  props: z.object({
    text: z.string().min(1),
  }),
  component: ({ props }) => <MantineText>{props.text}</MantineText>,
});

const Stat = defineComponent({
  name: "Stat",
  description: "A labeled snapshot metric whose value is already known.",
  props: z.object({
    label: z.string().min(1),
    value: z.string().min(1),
    hint: z.string().optional(),
  }),
  component: ({ props }) => (
    <MantineStack gap={2}>
      <MantineText size="sm" c="dimmed">
        {props.label}
      </MantineText>
      <MantineTitle order={4}>{props.value}</MantineTitle>
      {props.hint ? (
        <MantineText size="sm" c="dimmed">
          {props.hint}
        </MantineText>
      ) : null}
    </MantineStack>
  ),
});

const Table = defineComponent({
  name: "Table",
  description: "A read-only table. columns and each row are strings.",
  props: z.object({
    columns: z.array(z.string().min(1)).min(1),
    rows: z.array(z.array(z.string())).min(1),
  }),
  component: ({ props }) => (
    <MantineTable>
      <MantineTable.Thead>
        <MantineTable.Tr>
          {props.columns.map((column) => (
            <MantineTable.Th key={column} scope="col">
              {column}
            </MantineTable.Th>
          ))}
        </MantineTable.Tr>
      </MantineTable.Thead>
      <MantineTable.Tbody>
        {props.rows.map((row, index) => (
          <MantineTable.Tr key={index}>
            {props.columns.map((column, cell) => (
              <MantineTable.Td key={column}>{row[cell] ?? ""}</MantineTable.Td>
            ))}
          </MantineTable.Tr>
        ))}
      </MantineTable.Tbody>
    </MantineTable>
  ),
});

const inputProps = z.object({
  name: z.string().min(1),
  label: z.string().min(1),
  placeholder: z.string().optional(),
  type: z.enum(["text", "email", "number"]).optional(),
  value: z.string().optional(),
});

function InputField({ props }: { props: z.infer<typeof inputProps> }) {
  const field = useStateField(props.name, props.value ?? "");
  return (
    <TextInput
      name={props.name}
      label={props.label}
      placeholder={props.placeholder}
      type={props.type ?? "text"}
      value={typeof field.value === "string" ? field.value : ""}
      onChange={(event) => field.setValue(event.currentTarget.value)}
    />
  );
}

const Input = defineComponent({
  name: "Input",
  description: "A text field. name is the form key sent back on submit.",
  props: inputProps,
  component: InputField,
});

const selectProps = z.object({
  name: z.string().min(1),
  label: z.string().min(1),
  options: z.array(z.string().min(1)).min(1),
  value: z.string().optional(),
});

function SelectField({ props }: { props: z.infer<typeof selectProps> }) {
  const field = useStateField(props.name, props.value ?? "");
  return (
    <MantineSelect
      name={props.name}
      label={props.label}
      data={props.options}
      value={
        typeof field.value === "string" && field.value ? field.value : null
      }
      onChange={(value) => field.setValue(value ?? "")}
    />
  );
}

const Select = defineComponent({
  name: "Select",
  description:
    "A single-choice field. options are the visible labels and values.",
  props: selectProps,
  component: SelectField,
});

const buttonProps = z.object({
  label: z.string().min(1),
  action: action().optional(),
  variant: z.enum(["primary", "secondary"]).optional(),
});

function ActionButton({ props }: { props: z.infer<typeof buttonProps> }) {
  const triggerAction = useTriggerAction();
  const formName = useFormName();
  return (
    <MantineButton
      type="button"
      variant={props.variant === "secondary" ? "default" : "filled"}
      onClick={() => triggerAction(props.label, formName, props.action)}
    >
      {props.label}
    </MantineButton>
  );
}

const Button = defineComponent({
  name: "Button",
  description: "A button. Use @ToAssistant to send the form or a follow-up.",
  props: buttonProps,
  component: ActionButton,
});

const Form = defineComponent({
  name: "Form",
  description:
    "Collects field values. fields and buttons are child components.",
  props: z.object({
    name: z.string().min(1),
    fields: z.array(z.union([Input.ref, Select.ref])).min(1),
    buttons: z.array(Button.ref).min(1),
  }),
  component: ({ props, renderNode }) => (
    <FormNameContext.Provider value={props.name}>
      <MantineStack gap="sm">
        {renderNode(props.fields)}
        <Group gap="sm">{renderNode(props.buttons)}</Group>
      </MantineStack>
    </FormNameContext.Provider>
  ),
});

const Card = defineComponent({
  name: "Card",
  description: "A bordered group with an optional title.",
  props: z.object({
    children: z.array(
      z.union([Title.ref, Text.ref, Stat.ref, Table.ref, Form.ref]),
    ),
    title: z.string().optional(),
  }),
  component: ({ props, renderNode }) => (
    <MantineCard withBorder>
      <MantineStack gap="sm">
        {props.title ? (
          <MantineTitle order={4}>{props.title}</MantineTitle>
        ) : null}
        {renderNode(props.children)}
      </MantineStack>
    </MantineCard>
  ),
});

const Stack = defineComponent({
  name: "Stack",
  description: "The root layout. children stack vertically.",
  props: z.object({
    children: z.array(
      z.union([Title.ref, Text.ref, Stat.ref, Table.ref, Form.ref, Card.ref]),
    ),
  }),
  component: ({ props, renderNode }) => (
    <MantineStack gap="md">{renderNode(props.children)}</MantineStack>
  ),
});

/** Chat's OpenUI library: generated forms and snapshot dashboards, no Query or Mutation. */
export const library = createLibrary({
  root: "Stack",
  components: [
    Stack,
    Card,
    Title,
    Text,
    Stat,
    Table,
    Form,
    Input,
    Select,
    Button,
  ],
  componentGroups: [
    {
      name: "Layout",
      components: ["Stack", "Card", "Title", "Text"],
    },
    {
      name: "Dashboard",
      components: ["Stat", "Table"],
      notes: [
        "Put snapshot values in the program. Do not use Query or Mutation.",
      ],
    },
    {
      name: "Forms",
      components: ["Form", "Input", "Select", "Button"],
      notes: [
        "Form(name, fields, buttons). Each field is its own statement.",
        "Submit with Button(label, @ToAssistant(message)).",
      ],
    },
  ],
});

export const FORM_SAMPLE = `root = Stack([title, form])
title = Title("Book a visit")
form = Form("visit", [nameField, dayField], [submitBtn])
nameField = Input("name", "Name", "Your name")
dayField = Select("day", "Day", ["Monday", "Tuesday"])
submitBtn = Button("Submit", @ToAssistant("Book this visit"), "primary")`;

export const DASHBOARD_SAMPLE = `root = Stack([title, summary, stats, table])
title = Title("Launch readiness")
summary = Text("One of two checks is ready.")
stats = Card([ready, review], "Summary")
ready = Stat("Ready", "1")
review = Stat("In review", "1")
table = Table(["Check", "Status"], [["Documentation", "Ready"], ["Accessibility", "In review"]])`;
