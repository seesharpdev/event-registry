using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using EventContracts;
using EventRegistry.Sample;
using EventRegistry.Sample.Consumers;
using EventRegistry.Sample.Envelope;
using MassTransit;
using MassTransit.Testing;
using Microsoft.Extensions.DependencyInjection;
using V1 = EventContracts.Orders.V1;
using V2 = EventContracts.Orders.V2;

namespace EventRegistry.Sample.Tests;

public class CloudEventsHeadersTests
{
    const string Source = "/services/orders-service";

    static readonly Regex Rfc3339Utc = new(
        @"^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?Z$",
        RegexOptions.CultureInvariant);

    [Fact]
    public void Contracts_carry_the_type_of_their_registry_folder()
    {
        Assert.Equal("orders.OrderCreated.v1", EventTypeAttribute.Of<V1.OrderCreated>());
        Assert.Equal("orders.OrderCreated.v2", EventTypeAttribute.Of<V2.OrderCreated>());
        Assert.Equal("orders.OrderCancelled.v1", EventTypeAttribute.Of<EventContracts.Orders.V1.OrderCancelled>());
        Assert.Equal("billing.InvoiceIssued.v1", EventTypeAttribute.Of<EventContracts.Billing.V1.InvoiceIssued>());
        Assert.Null(EventTypeAttribute.Of<NotAContract>());
    }

    [Fact]
    public async Task V1_publish_carries_the_attributes_as_headers_and_the_payload_as_body()
    {
        var message = OrderSamples.LoadV1();
        await using var provider = CreateHarness(out var observed);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        var before = DateTimeOffset.UtcNow.AddSeconds(-1);
        await harness.Bus.Publish(message);
        Assert.True(await harness.Consumed.Any<V1.OrderCreated>());

        var attributes = observed.For(message.OrderId);
        Assert.NotNull(attributes);
        Assert.Equal("1.0", attributes.SpecVersion);
        Assert.Equal("orders.OrderCreated.v1", attributes.Type);
        Assert.Equal(Source, attributes.Source);
        Assert.True(Guid.TryParse(attributes.Id, out _));
        Assert.NotNull(attributes.Time);
        Assert.InRange(attributes.Time.Value, before, DateTimeOffset.UtcNow.AddSeconds(1));
        Assert.NotNull(attributes.CorrelationId);
    }

    [Fact]
    public async Task The_raw_time_header_is_RFC_3339_in_UTC()
    {
        var message = OrderSamples.LoadV1();
        await using var provider = CreateHarness(out _);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(message);
        Assert.True(await harness.Consumed.Any<V1.OrderCreated>());

        var consumed = harness.Consumed.Select<V1.OrderCreated>().Single();
        Assert.True(consumed.Context.Headers.TryGetHeader(CloudEventsHeaders.Time, out var raw));
        var time = Assert.IsType<string>(raw);

        Assert.Matches(Rfc3339Utc, time);
        Assert.True(DateTimeOffset.TryParseExact(
            time, "yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out _));
    }

    [Theory]
    [InlineData("2026-12-11T10:15:30.123Z", true)]
    [InlineData("2026-12-11T10:15:30Z", true)]
    [InlineData("2026-12-11 10:15:30Z", false)]
    [InlineData("2026-12-11T10:15:30", false)]
    [InlineData("12/11/2026 10:15:30", false)]
    [InlineData("yesterday", false)]
    public void The_RFC_3339_pattern_rejects_malformed_times(string value, bool expected)
    {
        Assert.Equal(expected, Rfc3339Utc.IsMatch(value));
    }

    [Fact]
    public async Task V2_publish_has_its_own_type()
    {
        var message = OrderSamples.LoadV2();
        await using var provider = CreateHarness(out var observed);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(message);
        Assert.True(await harness.Consumed.Any<V2.OrderCreated>());

        Assert.Equal("orders.OrderCreated.v2", observed.For(message.OrderId)?.Type);
    }

    [Fact]
    public async Task Id_is_the_MessageId()
    {
        var message = OrderSamples.LoadV1();
        var messageId = Guid.NewGuid();
        await using var provider = CreateHarness(out var observed);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(message, context => context.MessageId = messageId);
        Assert.True(await harness.Consumed.Any<V1.OrderCreated>());

        Assert.Equal(messageId.ToString(), observed.For(message.OrderId)?.Id);
    }

    [Fact]
    public async Task Correlationid_is_the_ConversationId()
    {
        var message = OrderSamples.LoadV1();
        var conversationId = Guid.NewGuid();
        await using var provider = CreateHarness(out var observed);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(message, context => context.ConversationId = conversationId);
        Assert.True(await harness.Consumed.Any<V1.OrderCreated>());

        Assert.Equal(conversationId, observed.For(message.OrderId)?.CorrelationId);
        var consumed = harness.Consumed.Select<V1.OrderCreated>().Single();
        Assert.Equal(conversationId, consumed.Context.ConversationId);
    }

    [Fact]
    public async Task A_publish_that_starts_a_flow_gets_a_correlationid_equal_to_its_ConversationId()
    {
        var message = OrderSamples.LoadV1();
        await using var provider = CreateHarness(out var observed);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(message);
        Assert.True(await harness.Consumed.Any<V1.OrderCreated>());

        var consumed = harness.Consumed.Select<V1.OrderCreated>().Single();
        Assert.NotNull(consumed.Context.ConversationId);
        Assert.Equal(consumed.Context.ConversationId, observed.For(message.OrderId)?.CorrelationId);
    }

    [Fact]
    public async Task A_publish_from_a_consumer_keeps_the_correlationid_of_the_flow()
    {
        var message = OrderSamples.LoadV1();
        var conversationId = Guid.NewGuid();
        var cancellation = new ForwardedCancellation();
        await using var provider = new ServiceCollection()
            .AddSingleton(cancellation)
            .AddCloudEventsHeaders(Source)
            .AddMassTransitTestHarness(cfg =>
            {
                cfg.AddConsumer<CancelOnOrderCreatedConsumer>();
                cfg.AddConsumer<ObserveCancellationConsumer>();
                cfg.UsingInMemory((context, bus) =>
                {
                    bus.UseCloudEventsHeaders(context);
                    bus.ConfigureEndpoints(context);
                });
            })
            .BuildServiceProvider(true);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(message, context => context.ConversationId = conversationId);
        Assert.True(await harness.Consumed.Any<EventContracts.Orders.V1.OrderCancelled>());

        // The cancellation is published from inside a consumer, so it starts with the headers of the
        // OrderCreated it is a reaction to. None of those may leak into its own attributes.
        var parent = cancellation.Parent;
        var forwarded = cancellation.Attributes;
        Assert.NotNull(parent);
        Assert.NotNull(forwarded);
        Assert.Equal("orders.OrderCreated.v1", parent.Type);
        Assert.Equal("orders.OrderCancelled.v1", forwarded.Type);
        Assert.NotEqual(parent.Id, forwarded.Id);
        Assert.Equal(conversationId, parent.CorrelationId);
        Assert.Equal(conversationId, forwarded.CorrelationId);
    }

    [Fact]
    public async Task Traceparent_comes_from_the_publishing_activity_and_is_not_the_correlationid()
    {
        var message = OrderSamples.LoadV1();
        using var source = new ActivitySource("EventRegistry.Sample.Tests");
        using var listener = new ActivityListener
        {
            ShouldListenTo = candidate => candidate.Name == source.Name,
            Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllData
        };
        ActivitySource.AddActivityListener(listener);

        await using var provider = CreateHarness(out var observed);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        using var activity = source.StartActivity("publish order");
        Assert.NotNull(activity);
        await harness.Bus.Publish(message);
        Assert.True(await harness.Consumed.Any<V1.OrderCreated>());

        var attributes = observed.For(message.OrderId);
        Assert.Equal(activity.Id, attributes?.TraceParent);
        Assert.Matches("^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$", attributes?.TraceParent);
        Assert.NotEqual(attributes?.CorrelationId?.ToString("N"), activity.TraceId.ToHexString());
    }

    [Fact]
    public async Task Without_an_activity_there_is_no_traceparent()
    {
        var message = OrderSamples.LoadV1();
        await using var provider = CreateHarness(out var observed);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        Assert.Null(Activity.Current);
        await harness.Bus.Publish(message);
        Assert.True(await harness.Consumed.Any<V1.OrderCreated>());

        Assert.Null(observed.For(message.OrderId)?.TraceParent);
    }

    [Fact]
    public async Task The_attributes_are_always_the_publishers_own()
    {
        var message = OrderSamples.LoadV1();
        await using var provider = CreateHarness(out var observed);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(message, context =>
        {
            context.Headers.Set(CloudEventsHeaders.Source, "/services/shipping-service");
            context.Headers.Set(CloudEventsHeaders.Subject, "an inherited subject");
        });
        Assert.True(await harness.Consumed.Any<V1.OrderCreated>());

        Assert.Equal(Source, observed.For(message.OrderId)?.Source);
        var consumed = harness.Consumed.Select<V1.OrderCreated>().Single();
        Assert.False(consumed.Context.Headers.TryGetHeader(CloudEventsHeaders.Subject, out _));
    }

    [Fact]
    public async Task A_message_that_is_not_a_registry_contract_gets_no_attributes()
    {
        await using var provider = new ServiceCollection()
            .AddCloudEventsHeaders(Source)
            .AddMassTransitTestHarness(cfg =>
            {
                cfg.AddConsumer<NotAContractConsumer>();
                cfg.UsingInMemory((context, bus) =>
                {
                    bus.UseCloudEventsHeaders(context);
                    bus.ConfigureEndpoints(context);
                });
            })
            .BuildServiceProvider(true);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(new NotAContract(Guid.NewGuid()));
        Assert.True(await harness.Consumed.Any<NotAContract>());

        var consumed = harness.Consumed.Select<NotAContract>().Single();
        Assert.False(consumed.Context.Headers.TryGetHeader(CloudEventsHeaders.Type, out _));
        Assert.Null(CloudEventAttributes.From(consumed.Context));
    }

    [Fact]
    public async Task A_publisher_without_the_filter_gives_a_consumer_no_attributes()
    {
        var message = OrderSamples.LoadV1();
        var observed = new ObservedEnvelopes();
        await using var provider = new ServiceCollection()
            .AddSingleton(observed)
            .AddMassTransitTestHarness(cfg => cfg.AddConsumer<OrderCreatedEnvelopeConsumer>())
            .BuildServiceProvider(true);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(message);
        Assert.True(await harness.Consumed.Any<V1.OrderCreated>());

        Assert.True(observed.Saw(message.OrderId));
        Assert.Null(observed.For(message.OrderId));
    }

    [Fact]
    public void Structured_form_has_the_attribute_names_of_the_envelope_schema()
    {
        var message = OrderSamples.LoadV1();
        var envelope = EventEnvelope<V1.OrderCreated>.Create(
            message,
            Source,
            id: Guid.Parse("3f2b8c1e-7a4d-4e9b-9c6a-2d5e8f1a4b7c"),
            time: DateTimeOffset.Parse("2026-03-05T22:15:31Z", CultureInfo.InvariantCulture)) with
        {
            TraceParent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
        };

        // Web defaults give the payload its camelCase names, as in the registry examples.
        using var json = JsonDocument.Parse(
            JsonSerializer.Serialize(envelope, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        var root = json.RootElement;

        Assert.Equal("1.0", root.GetProperty("specversion").GetString());
        Assert.Equal("orders.OrderCreated.v1", root.GetProperty("type").GetString());
        Assert.Equal(Source, root.GetProperty("source").GetString());
        Assert.Equal("application/json", root.GetProperty("datacontenttype").GetString());
        Assert.Equal("3f2b8c1e-7a4d-4e9b-9c6a-2d5e8f1a4b7c", root.GetProperty("id").GetString());
        Assert.Equal("3f2b8c1e-7a4d-4e9b-9c6a-2d5e8f1a4b7c", root.GetProperty("correlationid").GetString());
        Assert.Equal(message.OrderId, root.GetProperty("data").GetProperty("orderId").GetGuid());
        Assert.False(root.TryGetProperty("dataschema", out _));

        var schema = EnvelopeSchemaProperties();
        var unknown = root.EnumerateObject().Select(property => property.Name).Except(schema.Names).ToList();
        Assert.Empty(unknown);
        Assert.Empty(schema.Required.Except(root.EnumerateObject().Select(property => property.Name)));
    }

    [Fact]
    public void Structured_form_requires_a_registry_contract()
    {
        Assert.Throws<ArgumentException>(() =>
            EventEnvelope<NotAContract>.Create(new NotAContract(Guid.NewGuid()), Source));
    }

    [Fact]
    public void Header_names_are_the_envelope_attribute_names_with_the_prefix()
    {
        var schema = EnvelopeSchemaProperties();
        var constants = typeof(CloudEventsHeaders)
            .GetFields(BindingFlags.Public | BindingFlags.Static)
            .Where(field => field.IsLiteral && field.Name is not ("Prefix" or "SpecVersionValue" or "DataContentTypeValue"))
            .Select(field => (string)field.GetRawConstantValue()!)
            .ToList();

        Assert.All(constants, name => Assert.StartsWith("cloudEvents_", name));
        var attributes = constants.Select(name => name["cloudEvents_".Length..]).Order().ToList();
        Assert.Equal(schema.Names.Except(["data"]).Order(), attributes);
    }

    static (HashSet<string> Names, HashSet<string> Required) EnvelopeSchemaProperties()
    {
        using var stream = typeof(CloudEventsHeadersTests).Assembly.GetManifestResourceStream("envelope-schema.json")
            ?? throw new InvalidOperationException("Embedded envelope schema was not found.");
        using var json = JsonDocument.Parse(stream);
        var names = json.RootElement.GetProperty("properties").EnumerateObject()
            .Select(property => property.Name).ToHashSet();
        var required = json.RootElement.GetProperty("required").EnumerateArray()
            .Select(item => item.GetString()!).ToHashSet();
        return (names, required);
    }

    static ServiceProvider CreateHarness(out ObservedEnvelopes observed)
    {
        var envelopes = new ObservedEnvelopes();
        observed = envelopes;
        return new ServiceCollection()
            .AddSingleton(envelopes)
            .AddCloudEventsHeaders(Source)
            .AddMassTransitTestHarness(cfg =>
            {
                cfg.AddConsumer<OrderCreatedEnvelopeConsumer>();
                cfg.UsingInMemory((context, bus) =>
                {
                    bus.UseCloudEventsHeaders(context);
                    bus.ConfigureEndpoints(context);
                });
            })
            .BuildServiceProvider(true);
    }

    public sealed class ForwardedCancellation
    {
        public CloudEventAttributes? Parent { get; set; }

        public CloudEventAttributes? Attributes { get; set; }
    }

    public sealed class CancelOnOrderCreatedConsumer : IConsumer<V1.OrderCreated>
    {
        readonly ForwardedCancellation _forwarded;

        public CancelOnOrderCreatedConsumer(ForwardedCancellation forwarded)
        {
            _forwarded = forwarded;
        }

        public Task Consume(ConsumeContext<V1.OrderCreated> context)
        {
            _forwarded.Parent = CloudEventAttributes.From(context);
            return context.Publish(new EventContracts.Orders.V1.OrderCancelled(
                context.Message.OrderId,
                context.Message.CustomerId,
                DateTimeOffset.UtcNow,
                EventContracts.Orders.V1.OrderCancelledReason.Other,
                EventContracts.Orders.V1.OrderCancelledCancelledBy.System,
                0m,
                context.Message.Currency,
                null));
        }
    }

    public sealed class ObserveCancellationConsumer : IConsumer<EventContracts.Orders.V1.OrderCancelled>
    {
        readonly ForwardedCancellation _forwarded;

        public ObserveCancellationConsumer(ForwardedCancellation forwarded)
        {
            _forwarded = forwarded;
        }

        public Task Consume(ConsumeContext<EventContracts.Orders.V1.OrderCancelled> context)
        {
            _forwarded.Attributes = CloudEventAttributes.From(context);
            return Task.CompletedTask;
        }
    }

    public sealed record NotAContract(Guid Id);

    public sealed class NotAContractConsumer : IConsumer<NotAContract>
    {
        public Task Consume(ConsumeContext<NotAContract> context) => Task.CompletedTask;
    }
}
