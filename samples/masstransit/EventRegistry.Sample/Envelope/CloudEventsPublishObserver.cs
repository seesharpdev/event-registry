using System.Diagnostics;
using System.Globalization;
using EventContracts;
using MassTransit;

namespace EventRegistry.Sample.Envelope;

/// <summary>
/// The CloudEvents source of this service, for example <c>/services/orders-service</c>.
/// Use the <c>owner</c> from the event's <c>metadata.json</c>.
/// </summary>
public sealed record CloudEventsOptions(string Source);

/// <summary>
/// Stamps the CloudEvents attributes on every registry contract as message headers
/// next to the payload, on MassTransit's own envelope. Only <c>Publish</c> is covered:
/// <c>Send</c> and request/response messages get no headers.
/// A message that is not a registry contract, such as a MassTransit fault, is left alone.
/// </summary>
/// <remarks>
/// This is a publish observer and not a publish filter on purpose. A publish filter runs before
/// the callback of <c>Publish(message, callback)</c>, so an id the caller sets there would not
/// match the header already stamped. <c>PrePublish</c> runs after the callback and sees the final ids.
/// </remarks>
public sealed class CloudEventsPublishObserver : IPublishObserver
{
    readonly CloudEventsOptions _options;
    readonly TimeProvider _time;

    public CloudEventsPublishObserver(CloudEventsOptions options, TimeProvider time)
    {
        _options = options;
        _time = time;
    }

    public Task PrePublish<T>(PublishContext<T> context)
        where T : class
    {
        var type = EventTypeAttribute.Of<T>();
        if (type is not null)
        {
            Stamp(context, type);
        }

        return Task.CompletedTask;
    }

    public Task PostPublish<T>(PublishContext<T> context)
        where T : class => Task.CompletedTask;

    public Task PublishFault<T>(PublishContext<T> context, Exception exception)
        where T : class => Task.CompletedTask;

    void Stamp(PublishContext context, string type)
    {
        // id is the MessageId and correlationid is the ConversationId. MassTransit assigns both,
        // and a publish from inside a consumer continues that consumer's conversation.
        // The fallbacks only cover a transport that left them empty, so a header is never blank.
        var messageId = context.MessageId ??= NewId.NextGuid();
        var conversationId = context.ConversationId ??= messageId;

        Set(context, CloudEventsHeaders.SpecVersion, CloudEventsHeaders.SpecVersionValue);
        Set(context, CloudEventsHeaders.Id, messageId.ToString());
        Set(context, CloudEventsHeaders.Source, _options.Source);
        Set(context, CloudEventsHeaders.Type, type);
        Set(context, CloudEventsHeaders.Time, FormatTime(_time.GetUtcNow()));
        Set(context, CloudEventsHeaders.DataContentType, CloudEventsHeaders.DataContentTypeValue);
        Set(context, CloudEventsHeaders.CorrelationId, conversationId.ToString());

        // Tracing is separate from correlation: traceparent is the W3C trace of the publishing activity.
        var activity = Activity.Current;
        var traced = activity is { IdFormat: ActivityIdFormat.W3C, Id: not null };
        Set(context, CloudEventsHeaders.TraceParent, traced ? activity!.Id : null);
        Set(context, CloudEventsHeaders.TraceState, traced ? NullIfEmpty(activity!.TraceStateString) : null);

        // This sample does not set the optional attributes.
        Set(context, CloudEventsHeaders.Subject, null);
        Set(context, CloudEventsHeaders.DataSchema, null);
    }

    // A publish from inside a consumer starts with the headers of the message being consumed.
    // Every attribute is written again, or removed, so none of the parent's leaks into this event.
    static void Set(PublishContext context, string name, string? value) =>
        context.Headers.Set(name, value);

    static string? NullIfEmpty(string? value) => string.IsNullOrEmpty(value) ? null : value;

    /// <summary>RFC 3339 in UTC, as the envelope schema expects.</summary>
    static string FormatTime(DateTimeOffset time) =>
        time.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
}
