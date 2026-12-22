import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';
import { Icon, type IconName } from './Icon';
import { Menu, useMenu } from './Menu';
import styles from './fields.module.css';

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'onChange'> {
  label: string;
  /** Keeps the label for screen readers only. */
  hideLabel?: boolean;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  hint?: ReactNode;
  icon?: IconName;
  /** Controls inside the right edge of the field. */
  trailing?: ReactNode;
  code?: boolean;
  ref?: Ref<HTMLInputElement>;
}

export function TextField({
  label,
  hideLabel,
  value,
  onChange,
  error,
  hint,
  icon,
  trailing,
  code,
  className,
  ref,
  ...rest
}: TextFieldProps) {
  const id = useId();
  const message = error ?? hint;
  return (
    <div className={[styles.field, className].filter(Boolean).join(' ')}>
      <label htmlFor={id} className={hideLabel ? 'visually-hidden' : styles.label}>
        {label}
      </label>
      <div className={styles.box} data-invalid={error ? true : undefined}>
        {icon && <Icon name={icon} size={16} className={styles.leading} />}
        <input
          ref={ref}
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={code ? styles.code : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={message ? `${id}-message` : undefined}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          {...rest}
        />
        {trailing}
      </div>
      {message && (
        <p id={`${id}-message`} className={error ? styles.error : styles.hint} role={error ? 'alert' : undefined}>
          {message}
        </p>
      )}
    </div>
  );
}

interface SelectOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

interface SelectProps<T extends string> {
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Width in pixels. Fills its container by default. */
  width?: number;
}

export function Select<T extends string>({ label, value, options, onChange, disabled, width }: SelectProps<T>) {
  const menu = useMenu();
  const current = options.find((option) => option.value === value);
  return (
    <>
      <button
        type="button"
        className={styles.select}
        style={{ width }}
        disabled={disabled}
        aria-label={`${label}: ${current?.label ?? value}`}
        aria-haspopup="menu"
        aria-expanded={menu.isOpen}
        onClick={(event) => menu.toggleFrom(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          menu.toggleFrom(event.currentTarget);
        }}
      >
        <span className="truncate">{current?.label ?? value}</span>
        <Icon name="chevron-down" size={14} />
      </button>
      {menu.state && (
        <Menu
          label={label}
          anchor={menu.state.anchor}
          opener={menu.state.opener}
          minWidth={menu.state.opener?.offsetWidth}
          onClose={menu.close}
          items={options.map((option) => ({
            label: option.label,
            hint: option.hint,
            checked: option.value === value,
            onSelect: () => onChange(option.value),
          }))}
        />
      )}
    </>
  );
}

interface SwitchProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

export function Switch({ label, checked, onChange, disabled }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={styles.switch}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

interface CheckboxProps {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function Checkbox({ label, checked, onChange }: CheckboxProps) {
  return (
    <label className={styles.checkbox}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className={styles.tick}>{checked && <Icon name="check" size={13} />}</span>
      <span>{label}</span>
    </label>
  );
}

interface StepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
}

export function Stepper({ label, value, min, max, step = 1, onChange, format = String }: StepperProps) {
  const set = (next: number): void => onChange(Math.min(max, Math.max(min, Math.round(next * 100) / 100)));
  return (
    <div
      className={styles.stepper}
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={format(value)}
      onKeyDown={(event) => {
        const delta = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step }[event.key];
        if (delta === undefined) return;
        event.preventDefault();
        set(value + delta);
      }}
    >
      <button type="button" tabIndex={-1} aria-hidden="true" disabled={value <= min} onClick={() => set(value - step)}>
        <Icon name="minus" size={14} />
      </button>
      <output>{format(value)}</output>
      <button type="button" tabIndex={-1} aria-hidden="true" disabled={value >= max} onClick={() => set(value + step)}>
        <Icon name="plus" size={14} />
      </button>
    </div>
  );
}

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: readonly { value: T; label: string; icon?: IconName }[];
  onChange: (value: T) => void;
  /** Shows icons only and keeps the text for screen readers. */
  iconsOnly?: boolean;
}

export function Segmented<T extends string>({ label, value, options, onChange, iconsOnly }: SegmentedProps<T>) {
  const name = useId();
  return (
    <fieldset className={styles.segmented}>
      <legend className="visually-hidden">{label}</legend>
      {options.map((option) => (
        <label key={option.value} data-tip={iconsOnly ? option.label : undefined}>
          <input
            type="radio"
            name={name}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          <span>
            {option.icon && <Icon name={option.icon} size={16} />}
            <span className={iconsOnly ? 'visually-hidden' : undefined}>{option.label}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
