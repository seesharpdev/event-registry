using Microsoft.Extensions.DependencyInjection;
using MassTransit;

namespace EventRegistry.Sample.Envelope;

public static class CloudEventsExtensions
{
    /// <summary>
    /// Registers what <see cref="CloudEventsPublishObserver"/> needs.
    /// </summary>
    /// <param name="source">This service, as <c>/services/{owner}</c>.</param>
    public static IServiceCollection AddCloudEventsHeaders(this IServiceCollection services, string source)
    {
        services.AddSingleton(new CloudEventsOptions(source));
        services.AddSingleton(TimeProvider.System);
        return services;
    }

    /// <summary>
    /// Adds the CloudEvents attributes as headers on everything this bus publishes.
    /// Call it in the bus configuration, next to <c>ConfigureEndpoints</c>.
    /// </summary>
    public static void UseCloudEventsHeaders(this IBusFactoryConfigurator configurator, IRegistrationContext context) =>
        configurator.ConnectPublishObserver(new CloudEventsPublishObserver(
            context.GetRequiredService<CloudEventsOptions>(),
            context.GetRequiredService<TimeProvider>()));
}
