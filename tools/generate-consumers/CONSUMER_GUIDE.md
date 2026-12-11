# MassTransit Consumer Generation Guide

This guide explains how to generate MassTransit consumer scaffolding for services that consume domain events from the registry.

## Overview

The consumer generator reads event metadata to determine which services consume which events, then generates:
- C# consumer classes implementing `IConsumer<T>` for each schema version the service consumes
- Project file with MassTransit and dependencies
- Comprehensive README with setup instructions
- Proper logging and error handling structure

## Quick Start

### 1. Ensure Events Have Consumer Metadata

Each event's `metadata.json` should list consuming services:

```json
{
  "owner": "orders-service",
  "domain": "orders",
  "eventName": "OrderCreated",
  "version": "v1",
  "status": "active",
  "consumers": [
    "billing-service",
    "shipping-service",
    "analytics-service"
  ]
}
```

### 2. Generate Consumers

```bash
# For a specific service
node tools/generate-consumers/consumer-generator.js \
  --output ./generated \
  --service billing-service

# For all services
node tools/generate-consumers/consumer-generator.js \
  --output ./generated \
  --all-services
```

## Generated Structure

```
generated/
├── billing-service/
│   ├── BillingService.Consumers.csproj
│   ├── README.md
│   └── Consumers/
│       ├── OrderCreatedConsumer.cs
│       └── OrderCancelledConsumer.cs
├── shipping-service/
│   ├── ShippingService.Consumers.csproj
│   ├── README.md
│   └── Consumers/
│       └── OrderCreatedConsumer.cs
└── analytics-service/
    └── ...
```

## Generated Consumer Example

```csharp
using MassTransit;
using Microsoft.Extensions.Logging;
using V1 = EventContracts.Orders.V1;
using V2 = EventContracts.Orders.V2;

namespace BillingService.Consumers;

/// <summary>
/// Event emitted when a new order is successfully created. Version 2 adds optional shipping address and customer contact details.
/// </summary>
public class OrderCreatedConsumer :
    IConsumer<V1.OrderCreated>,
    IConsumer<V2.OrderCreated>
{
    private readonly ILogger<OrderCreatedConsumer> _logger;

    public OrderCreatedConsumer(ILogger<OrderCreatedConsumer> logger)
    {
        _logger = logger;
    }

    public async Task Consume(ConsumeContext<V1.OrderCreated> context)
    {
        var message = context.Message;

        _logger.LogInformation(
            "Consuming {EventName} {Version} from {Domain} domain",
            nameof(V1.OrderCreated),
            "v1",
            "orders"
        );

        // TODO: Implement your business logic here

        await Task.CompletedTask;

        _logger.LogInformation(
            "Successfully consumed {EventName} {Version}",
            nameof(V1.OrderCreated),
            "v1"
        );
    }

    public async Task Consume(ConsumeContext<V2.OrderCreated> context)
    {
        var message = context.Message;

        _logger.LogInformation(
            "Consuming {EventName} {Version} from {Domain} domain",
            nameof(V2.OrderCreated),
            "v2",
            "orders"
        );

        // TODO: Implement your business logic here

        await Task.CompletedTask;

        _logger.LogInformation(
            "Successfully consumed {EventName} {Version}",
            nameof(V2.OrderCreated),
            "v2"
        );
    }
}
```

## Version Handling

Each schema version is its own CLR type. `EventContracts.Orders.V1.OrderCreated` and `EventContracts.Orders.V2.OrderCreated` are different messages, and MassTransit routes on the full type. A consumer for one version does not receive the other.

For each service, domain, and event name, the generator writes one class. That class implements `IConsumer<T>` for every version the service consumes, using a namespace alias per version (`using V1 = EventContracts.Orders.V1`). Versions are ordered numerically, so `v2` comes before `v10`. `retired` and `sunset` versions are skipped. `active` and `deprecated` versions are included.

Groups are keyed by domain and event name. When one service consumes the same event name from two domains, the class and file include the domain (`OrdersOrderCreatedConsumer` and `BillingOrderCreatedConsumer`). A single domain keeps `{EventName}Consumer`. If a second domain later publishes that same event name, the generator renames `{EventName}Consumer` to `{Domain}{EventName}Consumer` for each domain and deletes the old file because it carries the generated-file marker.

A service listed only on v2, such as `notification-service` for `OrderCreated`, gets `IConsumer<V2.OrderCreated>` and no v1 method. The generated README names each `Consume` method.

## Regeneration

Generated consumer classes, the consumer project file, and the generated README carry the marker `event-registry:generated-consumer`. A later run deletes marked files that are no longer produced. Only files that contain the marker are ever deleted. Output written before the marker existed (commit `a76fb15` or earlier, consumer classes that start with `using MassTransit;` and have no `// <auto-generated>` header) is not recognized, so a stale pre-marker `*Consumer.cs` stays after regeneration. Delete those files once after upgrading. A hand-written file that only starts with `// <auto-generated>` is kept. Hand-written files stay, including when every version a service consumes is `retired` or `sunset`. A project folder from before the marker, whose `.Consumers.csproj` does not contain the marker, is left in place. Delete that folder once. `--check` compares the generated classes with the consumers and versions in metadata. It reports a missing file, a generated file the registry no longer expects, a missing `IConsumer<T>` interface, and an `IConsumer<T>` interface the registry does not expect, naming the file and the interface. `--check` only reads. It cannot be combined with `--service` or `--all-services`, and the generator exits with an error if you try. To generate and then verify, run the two commands one after the other.

## Integration Steps

### 1. Contract reference

The generated project restores the `EventContracts` package. The version is the latest `eventcontracts/v*` tag. When no tag exists yet, it is the baseline in [version.props](../generate-contracts/version.props), which is `2.0.0`.

```xml
<PackageReference Include="EventContracts" Version="2.0.0" />
```

`2.0.0` in that example is the baseline. Regeneration writes the released tag version into the project.

Compile against contracts generated in this repository instead of the package:

```bash
dotnet build -p:UseLocalContracts=true
```

That uses `../dotnet/EventContracts` and does not restore the package. The MassTransit sample sets `UseLocalContracts` so a clean clone builds after `npm run generate`.

### Restore from GitHub Packages

A restore that only knows nuget.org fails with `NU1101` because `EventContracts` is published to GitHub Packages. Add this `nuget.config` next to the project. The password is a GitHub token with `read:packages` in the `GITHUB_TOKEN` environment variable. Do not commit the token.

```xml
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources>
    <clear />
    <add key="github" value="https://nuget.pkg.github.com/seesharpdev/index.json" />
    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" />
  </packageSources>
  <packageSourceCredentials>
    <github>
      <add key="Username" value="seesharpdev" />
      <add key="ClearTextPassword" value="%GITHUB_TOKEN%" />
    </github>
  </packageSourceCredentials>
  <packageSourceMapping>
    <packageSource key="github">
      <package pattern="EventContracts" />
    </packageSource>
    <packageSource key="nuget.org">
      <package pattern="*" />
    </packageSource>
  </packageSourceMapping>
</configuration>
```

`packageSourceMapping` sends `EventContracts` to GitHub Packages and every other package to nuget.org. Pull-request CI does not use this feed. It packs a prerelease into a local folder.

### 2. Implement Business Logic

Replace the `TODO` comments with your actual implementation. Each version has its own `Consume` method:

```csharp
public async Task Consume(ConsumeContext<V1.OrderCreated> context)
{
    var message = context.Message;
    
    _logger.LogInformation("Processing order {OrderId}", message.OrderId);
    
    // Your business logic
    await _billingService.CreateInvoiceAsync(
        message.OrderId,
        message.CustomerId,
        message.TotalAmount,
        message.Currency
    );
    
    _logger.LogInformation("Invoice created for order {OrderId}", message.OrderId);
}
```

### 3. Register Consumers with MassTransit

#### ASP.NET Core (Program.cs)

```csharp
using MassTransit;
using BillingService.Consumers;

var builder = WebApplication.CreateBuilder(args);

// Add MassTransit
builder.Services.AddMassTransit(x =>
{
    // Register consumers
    x.AddConsumer<OrderCreatedConsumer>();
    x.AddConsumer<OrderCancelledConsumer>();

    // Configure RabbitMQ
    x.UsingRabbitMq((context, cfg) =>
    {
        cfg.Host(builder.Configuration["RabbitMQ:Host"], h =>
        {
            h.Username(builder.Configuration["RabbitMQ:Username"]);
            h.Password(builder.Configuration["RabbitMQ:Password"]);
        });

        cfg.ConfigureEndpoints(context);
    });
});

var app = builder.Build();
app.Run();
```

#### Console Application

```csharp
using MassTransit;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

var host = Host.CreateDefaultBuilder(args)
    .ConfigureServices((context, services) =>
    {
        services.AddMassTransit(x =>
        {
            x.AddConsumer<OrderCreatedConsumer>();
            
            x.UsingRabbitMq((context, cfg) =>
            {
                cfg.Host("rabbitmq://localhost");
                cfg.ConfigureEndpoints(context);
            });
        });
    })
    .Build();

await host.RunAsync();
```

### 4. Configuration

**appsettings.json:**
```json
{
  "RabbitMQ": {
    "Host": "amqps://b-xxxxx.mq.us-east-1.amazonaws.com:5671",
    "Username": "your-username",
    "Password": "your-password",
    "VirtualHost": "/"
  },
  "Logging": {
    "LogLevel": {
      "Default": "Information",
      "MassTransit": "Information"
    }
  }
}
```

**Environment Variables (Production):**
```bash
export RabbitMQ__Host="amqps://b-xxxxx.mq.us-east-1.amazonaws.com:5671"
export RabbitMQ__Username="prod-user"
export RabbitMQ__Password="secure-password"
```

## Advanced Configuration

### Custom Queue Names

```csharp
x.UsingRabbitMq((context, cfg) =>
{
    cfg.Host("rabbitmq://localhost");
    
    cfg.ReceiveEndpoint("billing-service-order-created", e =>
    {
        e.ConfigureConsumer<OrderCreatedConsumer>(context);
    });
});
```

### Retry Policy

```csharp
cfg.ReceiveEndpoint("billing-service-orders", e =>
{
    e.UseMessageRetry(r => r.Interval(3, TimeSpan.FromSeconds(5)));
    e.ConfigureConsumer<OrderCreatedConsumer>(context);
});
```

### Circuit Breaker

```csharp
cfg.ReceiveEndpoint("billing-service-orders", e =>
{
    e.UseCircuitBreaker(cb =>
    {
        cb.TrackingPeriod = TimeSpan.FromMinutes(1);
        cb.TripThreshold = 15;
        cb.ActiveThreshold = 10;
        cb.ResetInterval = TimeSpan.FromMinutes(5);
    });
    
    e.ConfigureConsumer<OrderCreatedConsumer>(context);
});
```

### Dead Letter Queue

```csharp
cfg.ReceiveEndpoint("billing-service-orders", e =>
{
    e.UseMessageRetry(r => r.Interval(3, TimeSpan.FromSeconds(5)));
    
    e.BindDeadLetterQueue("billing-service-orders-error");
    
    e.ConfigureConsumer<OrderCreatedConsumer>(context);
});
```

## Testing

### Unit Testing

```csharp
using Xunit;
using Moq;
using MassTransit;
using Microsoft.Extensions.Logging;

public class OrderCreatedConsumerTests
{
    [Fact]
    public async Task Consume_ValidMessage_ProcessesSuccessfully()
    {
        // Arrange
        var logger = new Mock<ILogger<OrderCreatedConsumer>>();
        var billingService = new Mock<IBillingService>();
        
        var consumer = new OrderCreatedConsumer(logger.Object, billingService.Object);
        
        var message = new V1.OrderCreated(
            OrderId: Guid.NewGuid(),
            CustomerId: Guid.NewGuid(),
            TotalAmount: 100.00m,
            Currency: "USD",
            CreatedAt: DateTimeOffset.UtcNow,
            Items: new List<V1.OrderCreatedItem>()
        );
        
        var context = Mock.Of<ConsumeContext<V1.OrderCreated>>(
            x => x.Message == message
        );
        
        // Act
        await consumer.Consume(context);
        
        // Assert
        billingService.Verify(
            x => x.CreateInvoiceAsync(
                message.OrderId,
                It.IsAny<decimal>()
            ),
            Times.Once
        );
    }
}
```

### Integration testing with the in-memory harness

[`samples/masstransit/`](../../samples/masstransit/) is a `net10.0` publisher/consumer sample. It sets `UseLocalContracts`, so it compiles against `generated/dotnet/EventContracts`. It uses MassTransit's in-memory transport, so neither `dotnet test` nor the console needs a broker. Generate the contracts first:

```bash
npm run generate
dotnet test samples/masstransit/EventRegistry.Sample.slnx -c Release
dotnet run --project samples/masstransit/EventRegistry.Sample.Console -c Release
```

`OrderCreatedConsumer` implements `IConsumer<V1.OrderCreated>` only. `OrderCreatedMultiVersionConsumer` implements both `IConsumer<V1.OrderCreated>` and `IConsumer<V2.OrderCreated>`. The console publishes one message of each version and prints which consumer received which one.

A harness test registers the consumer, publishes a record, and asserts it was consumed:

```csharp
using EventRegistry.Sample;
using EventRegistry.Sample.Consumers;
using MassTransit;
using MassTransit.Testing;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

public class OrderCreatedHarnessTest
{
    [Fact]
    public async Task ConsumesOrderCreatedV1()
    {
        var observed = new ObservedOrders();
        var message = OrderSamples.LoadV1();

        await using var provider = new ServiceCollection()
            .AddSingleton(observed)
            .AddMassTransitTestHarness(x => x.AddConsumer<OrderCreatedConsumer>())
            .BuildServiceProvider(true);

        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();
        await harness.Bus.Publish(message);

        Assert.True(await harness.Consumed.Any<EventContracts.Orders.V1.OrderCreated>());
        Assert.Contains(message.OrderId, observed.OrderIds);
    }
}
```

## Troubleshooting

### Consumer Not Receiving Messages

1. **Check queue binding:**
   ```bash
   # View queues on Amazon MQ console
   # Or use rabbitmqadmin
   rabbitmqadmin list queues name messages
   ```

2. **Verify exchange routing:**
   ```bash
   rabbitmqadmin list bindings
   ```

3. **Enable MassTransit diagnostic logging:**
   ```json
   {
     "Logging": {
       "LogLevel": {
         "MassTransit": "Debug"
       }
     }
   }
   ```

### Connection Issues

1. **Test connectivity:**
   ```bash
   telnet b-xxxxx.mq.us-east-1.amazonaws.com 5671
   ```

2. **Check credentials:**
   - Verify username/password in AWS Console
   - Ensure IAM policies allow AmazonMQ access

3. **SSL/TLS issues:**
   ```csharp
   cfg.Host("amqps://host:5671", h =>
   {
       h.Username("user");
       h.Password("pass");
       h.UseSsl(s =>
       {
           s.Protocol = System.Security.Authentication.SslProtocols.Tls12;
       });
   });
   ```

### Message Serialization Errors

Producers and consumers need the same `EventContracts` version. That version is the latest `eventcontracts/v*` tag:

```bash
dotnet list package | grep EventContracts
```

## CI/CD Integration

### GitHub Actions

[consumer-generation.yml](../../.github/workflows/consumer-generation.yml) generates consumers and pins `actions/checkout`, `actions/setup-node`, and `actions/upload-artifact` to commit SHAs. A service workflow uses those same pins, then runs the generator:

```yaml
name: Generate and Deploy Consumers

on:
  workflow_dispatch:
    inputs:
      service:
        description: 'Service name'
        required: true

jobs:
  generate:
    runs-on: ubuntu-latest
    steps:
      - name: Install dependencies
        run: |
          cd tools
          npm install

      - name: Generate consumers
        run: |
          node tools/generate-consumers/consumer-generator.js \
            --output ./generated \
            --service ${{ github.event.inputs.service }}
```

## Best Practices

1. **One Consumer Per Event Type** - Don't create multiple consumers for the same event in one service
2. **Idempotency** - Consumers should be idempotent (safe to process same message multiple times)
3. **Error Handling** - Always log errors and let MassTransit handle retries
4. **Keep It Simple** - Consumers should orchestrate, not implement complex logic
5. **Test Thoroughly** - Unit test business logic, integration test with test harness
6. **Monitor** - Use MassTransit's built-in metrics and health checks
7. **Version Compatibility** - Implement the Consume method for each schema version the service still receives

## Related Documentation

- [Main README](../../README.md)
- [MassTransit Documentation](https://masstransit.io/)
- [Amazon MQ for RabbitMQ](https://docs.aws.amazon.com/amazon-mq/latest/developer-guide/working-with-rabbitmq.html)
