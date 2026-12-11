# Event Envelope

Every event carries a small set of attributes next to its payload: who sent it, what it is, when, and which flow it belongs to. The registry uses the [CloudEvents 1.0](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md) attribute names for them, and the `cloudEvents_` header names of the [AMQP protocol binding](https://github.com/cloudevents/spec/blob/main/cloudevents/bindings/amqp-protocol-binding.md) on the spec's main branch. The v1.0.2 text of that binding only lists the `cloudEvents:` prefix. The main branch also allows `cloudEvents_`, and prefers it.

## Decision

- **The envelope is the CloudEvents attribute set, sent as message headers.** The event payload is the message that MassTransit serializes. These are CloudEvents-style headers on MassTransit's own envelope. They are not a CloudEvents binary-mode message as the AMQP binding defines it: the AMQP `content-type` stays MassTransit's (`application/vnd.masstransit+json`), and `datacontenttype` is sent as the header `cloudEvents_datacontenttype` where the binding would map it to `content-type`.
- **Event schemas do not change.** `schema.json` describes the payload, which CloudEvents calls `data`. No schema repeats `id`, `source`, `type`, `time` or `correlationId`.
- **The structured form is for documentation.** `envelope/v1/envelope.schema.json` describes the same attributes as one JSON document with the payload under `data`. The event catalog and the docs use it for example payloads. It is not what travels on the wire.

### Why headers and not a JSON envelope in the body

- MassTransit already wraps each message in its own envelope (message id, conversation id, sent time, message type). A second envelope in the body would double-wrap it.
- MassTransit has no built-in CloudEvents serializer. The third-party `CloudEventify.MassTransit` states that it is only tested for pure publish and subscribe, and custom serializers have been reported to break with the transactional outbox.
- Headers leave the generated contracts, `additionalProperties: false`, consumers that exist today and the V1 and V2 harness tests untouched. A consumer that ignores headers keeps working.

## Attributes

| CloudEvents attribute | Header | Value | MassTransit |
|---|---|---|---|
| `specversion` | `cloudEvents_specversion` | `1.0` | header |
| `id` | `cloudEvents_id` | uuid, unique per message | `MessageId` |
| `source` | `cloudEvents_source` | `/services/{owner}`, for example `/services/orders-service` | header |
| `type` | `cloudEvents_type` | `{domain}.{EventName}.{version}`, for example `orders.OrderCreated.v1` | header |
| `time` | `cloudEvents_time` | RFC 3339 publish time in UTC | header |
| `datacontenttype` | `cloudEvents_datacontenttype` | `application/json` | header |
| `correlationid` (extension) | `cloudEvents_correlationid` | uuid of the whole flow | `ConversationId` |
| `traceparent` (extension) | `cloudEvents_traceparent` | W3C Trace Context of the publishing activity | header, from `Activity.Current` |
| `tracestate` (extension) | `cloudEvents_tracestate` | W3C `tracestate`, only with `traceparent` | header |
| `dataschema`, `subject` | `cloudEvents_dataschema`, `cloudEvents_subject` | Optional. Allowed by the schema, not set by the sample | header |

The `cloudEvents_` prefix is the one the CloudEvents AMQP binding allows where a colon cannot be used. The names after the prefix are lowercase, as CloudEvents requires. For that reason the extension is `correlationid` and not `correlationId`.

### `type`

`type` is the event's place in the registry:

```
{domain}.{EventName}.{version}        orders.OrderCreated.v1
```

- It is the same string as the routing key in [naming.md](naming.md), and it maps to the folder `events/orders/OrderCreated/v1/` and to `EventContracts.Orders.V1.OrderCreated`.
- It is plain: no reverse-DNS prefix.
- A breaking change gets a new version folder, so a new `type`: `orders.OrderCreated.v2`. See [versioning.md](versioning.md). Consumers choose a version by the type they subscribe to.
- Pattern: `^[a-z][a-z0-9-]*\.[A-Z][A-Za-z0-9]*\.v[0-9]+$`.

### `source`

`source` is `/services/{owner}`, where `owner` is the service in `metadata.json`. It must be listed in [services.json](services.json), and it follows the service name rule in [naming.md](naming.md).

### Correlation and tracing

They answer different questions, so they are different attributes.

- `correlationid` ties together everything that happened because of one initial action. It is the MassTransit `ConversationId`. MassTransit starts a conversation on the first publish, and a publish from inside a consumer continues the conversation of the message being consumed.
- `traceparent` is the W3C trace context, for distributed tracing tools. It is taken from the current `Activity`, and it is absent when there is none.

Do not add `correlationId` to an event schema. The envelope carries it.

## What the registry checks

| Check | Where |
|---|---|
| The structured envelope schema itself compiles | `node tools/validate-envelope.js --all` |
| Every example, wrapped in the envelope, validates against `envelope/v1/envelope.schema.json` | same |
| `type` is built from the folder and matches the pattern, and `metadata.json` agrees with the folder | same |
| `source` follows from `owner`, and `owner` is a listed service | same |
| `data` validates against the event's own `schema.json` | same |
| A payload property named `correlationId` gives a warning, because it repeats the envelope | `node tools/validate-schema.js --all` |

All of them run in CI in the Schema Validation workflow.

## Generated contracts

`tools/generate-contracts` writes three shared types at the root of the `EventContracts` package, in its root namespace, and puts the type on every contract:

```csharp
namespace EventContracts.Orders.V1;

[EventType("orders.OrderCreated.v1")]
public record OrderCreated(/* ... */);
```

| Type | Use |
|---|---|
| `EventTypeAttribute` | Reads the `type` of a contract: `EventTypeAttribute.Of<OrderCreated>()` |
| `CloudEventsHeaders` | The header names above, as constants |
| `EventEnvelope<T>` | The structured form, for tests, HTTP and docs |

## MassTransit

`samples/masstransit/EventRegistry.Sample/Envelope/` shows the publisher and the consumer side.

```csharp
services.AddCloudEventsHeaders("/services/orders-service");
services.AddMassTransit(cfg =>
{
    cfg.UsingRabbitMq((context, bus) =>
    {
        bus.UseCloudEventsHeaders(context);
        bus.ConfigureEndpoints(context);
    });
});
```

```csharp
public Task Consume(ConsumeContext<OrderCreated> context)
{
    CloudEventAttributes? attributes = CloudEventAttributes.From(context);
    // attributes.Type, attributes.Source, attributes.CorrelationId, attributes.TraceParent
}
```

Two details that the sample's tests pin down:

- The headers are stamped by a **publish observer**, not a publish filter. A filter runs before the callback of `Publish(message, callback)`, so an id set there would not match the header.
- A publish from inside a consumer starts with the headers of the message being consumed. The observer rewrites every attribute, so the type, id and source of the parent never leak into the new event.

## Rollout

- **Only publish is covered.** The observer is a publish observer, so `Publish` carries the attributes. `Send` and request/response messages get no headers, and `CloudEventAttributes.From` returns `null` for them. The registry's events are published, so this is not a gap for them. Do not rely on the headers for a command sent to one endpoint.
- Add the observer to a publisher, then read the attributes in consumers. `CloudEventAttributes.From` returns `null` when a message has none, so consumers treat the attributes as optional until every publisher sends them.
- The envelope is versioned by the CloudEvents `specversion`. The registry's mapping in this document changes with a note in [governance.md](governance.md).

## Options that were not chosen

| Option | Why not |
|---|---|
| Keep payload-level fields and document it | Every schema would repeat the fields, and nothing would check them. |
| CloudEvents JSON in the message body | Needs a custom serializer, conflicts with MassTransit's own envelope and routing, and changes the wire format for every consumer. |
| Reverse-DNS `type` such as `com.example.orders.OrderCreated.v1` | The registry is one organization. The plain form equals the routing key. |
