using System.Globalization;
using EventContracts;
using MassTransit;

namespace EventRegistry.Sample.Envelope;

/// <summary>
/// The CloudEvents attributes a consumer reads from the message headers.
/// </summary>
/// <param name="SpecVersion">Always 1.0.</param>
/// <param name="Id">The MessageId of the publish.</param>
/// <param name="Source">The producing service, for example /services/orders-service.</param>
/// <param name="Type">Domain, event name and version, for example orders.OrderCreated.v1.</param>
/// <param name="Time">When the message was published. Null when the header is missing or unreadable.</param>
/// <param name="CorrelationId">The flow id (the ConversationId of the publisher).</param>
/// <param name="TraceParent">W3C traceparent of the publishing activity, when there was one.</param>
/// <param name="TraceState">W3C tracestate, when there was one.</param>
public sealed record CloudEventAttributes(
    string SpecVersion,
    string Id,
    string Source,
    string Type,
    DateTimeOffset? Time,
    Guid? CorrelationId,
    string? TraceParent,
    string? TraceState)
{
    /// <summary>
    /// Reads the attributes from a received message.
    /// Returns null when the publisher sent none, such as a publisher that predates the envelope,
    /// so a consumer treats the headers as optional.
    /// </summary>
    public static CloudEventAttributes? From(ConsumeContext context)
    {
        var specVersion = Header(context, CloudEventsHeaders.SpecVersion);
        var id = Header(context, CloudEventsHeaders.Id);
        var source = Header(context, CloudEventsHeaders.Source);
        var type = Header(context, CloudEventsHeaders.Type);
        if (specVersion is null || id is null || source is null || type is null)
        {
            return null;
        }

        return new CloudEventAttributes(
            specVersion,
            id,
            source,
            type,
            DateTimeOffset.TryParse(
                Header(context, CloudEventsHeaders.Time),
                CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal,
                out var time) ? time : null,
            Guid.TryParse(Header(context, CloudEventsHeaders.CorrelationId), out var correlationId)
                ? correlationId
                : null,
            Header(context, CloudEventsHeaders.TraceParent),
            Header(context, CloudEventsHeaders.TraceState));
    }

    static string? Header(ConsumeContext context, string name) =>
        context.Headers.TryGetHeader(name, out var value) ? value?.ToString() : null;
}
