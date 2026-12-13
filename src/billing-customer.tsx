import { wordInput } from "./word-input";
import { useState, type RefObject } from "react";
import { UserRound, Phone, ContactRound } from "lucide-react";
import type { Row } from "./lib";
import { phoneIdentity } from "../shared/customer-phone";

export type Buyer = { name: string; phone: string; id?: string };
export const emptyBuyer: Buyer = { name: "", phone: "" };
const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
export function resolveBuyer(contacts: Row[], buyer: Buyer) {
  const customers = contacts.filter((c) => c.kind === "customer");
  const name = normalize(buyer.name);
  const number = phoneIdentity(buyer.phone);
  const byName = name
    ? customers.filter((c) => normalize(c.name) === name)
    : [];
  const byPhone = number
    ? customers.filter((c) => phoneIdentity(c.phone ?? "") === number)
    : [];
  const selected = buyer.id
    ? customers.find((c) => c.id === buyer.id)
    : undefined;
  const matches = buyer.phone.trim() ? byPhone : byName;
  const customer = selected ?? (matches.length === 1 ? matches[0] : undefined);
  const suggestions = matches.length
    ? matches
    : name
      ? customers.filter((c) => normalize(c.name).includes(name))
      : [];
  let warning = "";
  if (buyer.id && !selected)
    warning = "Customer unavailable. Enter the name again.";
  else if (!selected && matches.length > 1)
    warning = "Choose the correct customer from the matches.";
  else if (!selected && buyer.phone.trim() && !number)
    warning = "Check the mobile number or leave it blank.";
  else if (!selected && customer && name && normalize(customer.name) !== name)
    warning =
      "This mobile belongs to " +
      customer.name +
      ". Select that customer or change the number.";
  else if (!customer && !name && number)
    warning = "Enter the new customer’s name.";
  return {
    customer,
    suggestions,
    warning,
    isNew: !!name && !customer && !warning,
  };
}

export function CustomerFields({
  buyer,
  change,
  lookup,
  seller,
  chooseSeller,
  people,
  ready,
  nameRef,
  focusProducts,
}: {
  buyer: Buyer;
  change: (value: Buyer) => void;
  lookup: ReturnType<typeof resolveBuyer>;
  seller: string;
  chooseSeller: (id: string) => void;
  people: Row[];
  ready: boolean;
  nameRef: RefObject<HTMLInputElement | null>;
  focusProducts: () => void;
}) {
  const [open, show] = useState(false),
    [index, highlight] = useState(-1);
  const { customer, suggestions, warning, isNew } = lookup;
  const options = suggestions.slice(0, 20);
  const visible =
    open && !!options.length && !buyer.id && (!customer || !!warning);
  function choose(c: Row) {
    change({ id: c.id, name: c.name, phone: c.phone ?? "" });
    show(false);
    highlight(-1);
  }
  return (
    <div
      className="customer-fields"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) show(false);
      }}
    >
      <div className="customer-lookup">
        <label htmlFor="billing-name">
          <UserRound /> Customer name
        </label>
        <input
          id="billing-name"
          ref={nameRef}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={visible}
          aria-controls={visible ? "customer-options" : undefined}
          aria-activedescendant={
            visible && index >= 0 ? "buyer-" + index : undefined
          }
          autoComplete="off"
          maxLength={140}
          value={buyer.name}
          placeholder="Type a name or leave blank for walk-in"
          disabled={!ready}
          onFocus={() => show(true)}
          {...wordInput((name) => {
            change({
              name,
              phone: buyer.id ? "" : buyer.phone,
            });
            highlight(-1);
            show(true);
          })}
          onKeyDown={(e) => {
            if (e.key === "Escape") show(false);
            if (options.length && ["ArrowDown", "ArrowUp"].includes(e.key)) {
              e.preventDefault();
              show(true);
              const next =
                e.key === "ArrowDown"
                  ? (index + 1) % options.length
                  : index <= 0
                    ? options.length - 1
                    : index - 1;
              highlight(next);
              requestAnimationFrame(() =>
                document
                  .getElementById("buyer-" + next)
                  ?.scrollIntoView({ block: "nearest" }),
              );
            }
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (visible && options[index]) choose(options[index]);
              else if (customer && !warning) choose(customer);
              else if (warning) return;
              document.getElementById("billing-seller")?.focus();
            }
          }}
        />
        {visible && (
          <div id="customer-options" role="listbox">
            {options.map((c, i) => (
              <button
                type="button"
                role="option"
                id={"buyer-" + i}
                key={c.id}
                aria-selected={index === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(c)}
              >
                <strong>{c.name}</strong>
                <span>{c.phone || c.email || "ID " + c.id.slice(0, 8)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <label>
        <Phone /> Mobile (optional)
        <input
          type="tel"
          maxLength={24}
          disabled={!ready}
          autoComplete="off"
          placeholder="Mobile number"
          value={buyer.phone || customer?.phone || ""}
          onFocus={(e) => {
            show(true);
            e.target.select();
          }}
          onChange={(e) => {
            change({ name: buyer.name, phone: e.target.value });
            show(true);
            highlight(-1);
          }}
        />
      </label>
      <label>
        <ContactRound /> Salesperson
        <select
          id="billing-seller"
          disabled={!ready}
          value={seller}
          onFocus={() => show(false)}
          onChange={(e) => chooseSeller(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              focusProducts();
            }
          }}
        >
          {people.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {(warning || isNew || customer) && (
        <p className={warning ? "buyer-warning" : "buyer-note"} role="status">
          {warning ||
            (isNew
              ? "New customer · Saves with this sale"
              : "Existing customer · " + customer?.name)}
        </p>
      )}
    </div>
  );
}
