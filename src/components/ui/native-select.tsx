import * as React from "react"
import { cn } from "@/lib/utils"
import { ChevronDownIcon } from "lucide-react"

function flattenNodeText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") {
    return ""
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node)
  }
  if (Array.isArray(node)) {
    return node.map(flattenNodeText).join("")
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return flattenNodeText(node.props.children)
  }
  return ""
}

function extractOptionEntries(
  children: React.ReactNode
): Array<{ value: string; label: string }> {
  const entries: Array<{ value: string; label: string }> = []
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement<{ value?: string | number; children?: React.ReactNode }>(child)) {
      return
    }
    if (child.type === React.Fragment) {
      entries.push(...extractOptionEntries(child.props.children))
      return
    }
    // Descend into <optgroup> / <NativeSelectOptGroup>
    if (
      child.type === "optgroup" ||
      child.type === NativeSelectOptGroup ||
      (typeof child.props.children !== "undefined" &&
        child.type !== "option" &&
        child.type !== NativeSelectOption)
    ) {
      entries.push(...extractOptionEntries(child.props.children))
      return
    }
    const label = flattenNodeText(child.props.children).replace(/\s+/g, " ").trim()
    const rawVal = child.props.value
    const value = rawVal !== undefined ? String(rawVal) : label
    entries.push({ value, label })
  })
  return entries
}

function NativeSelect({
  className,
  containerClassName,
  size = "default",
  children,
  value,
  defaultValue,
  onChange,
  ...props
}: Omit<React.ComponentProps<"select">, "size"> & {
  size?: "sm" | "default"
  /** Wrapper classes. Defaults to full width so selects fill form grids. */
  containerClassName?: string
}) {
  const options = React.useMemo(() => extractOptionEntries(children), [children])
  const [uncontrolledValue, setUncontrolledValue] = React.useState<string>(() =>
    defaultValue !== undefined ? String(defaultValue) : (options[0]?.value ?? "")
  )

  const currentValue = value !== undefined ? String(value) : uncontrolledValue
  const selectedLabel = React.useMemo(() => {
    const matched = options.find((opt) => opt.value === currentValue)
    return matched ? matched.label : (options[0]?.label ?? "")
  }, [options, currentValue])

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (value === undefined) {
      setUncontrolledValue(e.target.value)
    }
    onChange?.(e)
  }

  return (
    <div
      className={cn(
        "group/native-select relative w-full min-w-0 has-[select:disabled]:opacity-50",
        containerClassName
      )}
      data-slot="native-select-wrapper"
    >
      {/* Custom visual chrome: guarantees a single crisp chevron and clean ellipsis truncation across all engines */}
      <div
        aria-hidden="true"
        data-size={size}
        className={cn(
          "pointer-events-none flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs transition-[color,box-shadow] select-none data-[size=sm]:h-8 data-[size=sm]:py-1 dark:bg-input/30 group-hover/native-select:dark:bg-input/50",
          "group-has-[select:focus-visible]/native-select:border-ring group-has-[select:focus-visible]/native-select:ring-[3px] group-has-[select:focus-visible]/native-select:ring-ring/50",
          "group-has-[select[aria-invalid=true]]/native-select:border-destructive group-has-[select[aria-invalid=true]]/native-select:ring-destructive/20 dark:group-has-[select[aria-invalid=true]]/native-select:ring-destructive/40",
          className
        )}
      >
        <span data-slot="native-select-value" className="min-w-0 flex-1 truncate text-left">
          {selectedLabel}
        </span>
        <ChevronDownIcon
          className="size-4 shrink-0 text-muted-foreground opacity-60"
          aria-hidden="true"
          data-slot="native-select-icon"
        />
      </div>

      {/* Real interactive <select> overlaid transparently on top for native OS menu, keyboard a11y, and form semantics */}
      <select
        data-slot="native-select"
        data-size={size}
        value={value}
        defaultValue={defaultValue}
        onChange={handleChange}
        className={cn(
          "absolute inset-0 z-10 h-full w-full min-w-0 cursor-pointer appearance-none opacity-0 outline-none disabled:pointer-events-none disabled:cursor-not-allowed",
          className
        )}
        {...props}
      >
        {children}
      </select>
    </div>
  )
}

function NativeSelectOption({
  className,
  ...props
}: React.ComponentProps<"option">) {
  return (
    <option
      data-slot="native-select-option"
      className={cn("bg-[Canvas] text-[CanvasText]", className)}
      {...props}
    />
  )
}

function NativeSelectOptGroup({
  className,
  ...props
}: React.ComponentProps<"optgroup">) {
  return (
    <optgroup
      data-slot="native-select-optgroup"
      className={cn("bg-[Canvas] text-[CanvasText]", className)}
      {...props}
    />
  )
}

export { NativeSelect, NativeSelectOptGroup, NativeSelectOption }
