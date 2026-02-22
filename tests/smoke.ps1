param(
    [string]$CommandServiceUrl = 'http://localhost:8080',
    [string]$QueryServiceUrl = 'http://localhost:8081',
    [int]$ProjectionWaitSeconds = 4
)

$ErrorActionPreference = 'Stop'

function Assert-True {
    param(
        [bool]$Condition,
        [string]$Message
    )

    if (-not $Condition) {
        throw "ASSERTION FAILED: $Message"
    }
}

Write-Host 'Checking service health...'
$commandHealth = Invoke-RestMethod -Method Get -Uri "$CommandServiceUrl/health"
$queryHealth = Invoke-RestMethod -Method Get -Uri "$QueryServiceUrl/health"

Assert-True ($commandHealth.status -eq 'ok') 'command-service /health must return status=ok'
Assert-True ($queryHealth.status -eq 'ok') 'query-service /health must return status=ok'

Write-Host 'Capturing baseline analytics...'
$baselineCategory = Invoke-RestMethod -Method Get -Uri "$QueryServiceUrl/api/analytics/categories/electronics/revenue"
$baselineCustomer = Invoke-RestMethod -Method Get -Uri "$QueryServiceUrl/api/analytics/customers/777/lifetime-value"
$baselineCategoryRevenue = [decimal]$baselineCategory.totalRevenue
$baselineCategoryOrders = [int]$baselineCategory.totalOrders
$baselineCustomerSpent = [decimal]$baselineCustomer.totalSpent
$baselineCustomerOrderCount = [int]$baselineCustomer.orderCount

Write-Host 'Upserting customer...'
$customerRequest = @{
    customerId = 777
    name       = 'Smoke Customer'
    email      = 'smoke.customer@example.com'
}
$customerUpsert = Invoke-RestMethod -Method Post -Uri "$CommandServiceUrl/api/customers" -ContentType 'application/json' -Body ($customerRequest | ConvertTo-Json)
Assert-True ([int]$customerUpsert.customerId -eq 777) 'customer upsert must return customerId 777'

Write-Host 'Creating product...'
$productRequest = @{
    name     = 'Smoke Product'
    category = 'electronics'
    price    = 25
    stock    = 200
}
$product = Invoke-RestMethod -Method Post -Uri "$CommandServiceUrl/api/products" -ContentType 'application/json' -Body ($productRequest | ConvertTo-Json)
$productId = [int]$product.productId
Assert-True ($productId -gt 0) 'productId must be a positive integer'

Write-Host 'Creating order...'
$orderRequest = @{
    customerId = 777
    items      = @(
        @{
            productId = $productId
            quantity  = 3
            price     = 25
        }
    )
}
$order = Invoke-RestMethod -Method Post -Uri "$CommandServiceUrl/api/orders" -ContentType 'application/json' -Body ($orderRequest | ConvertTo-Json -Depth 5)
$orderId = [int]$order.orderId
Assert-True ($orderId -gt 0) 'orderId must be a positive integer'

Write-Host 'Changing product price...'
$priceChangeRequest = @{ price = 30 }
$priceChange = Invoke-RestMethod -Method Put -Uri "$CommandServiceUrl/api/products/$productId/price" -ContentType 'application/json' -Body ($priceChangeRequest | ConvertTo-Json)
Assert-True ([int]$priceChange.productId -eq $productId) 'price change response must match productId'
Assert-True ([decimal]$priceChange.price -eq [decimal]30) 'price change response must set price=30'

Write-Host "Waiting $ProjectionWaitSeconds seconds for projection..."
Start-Sleep -Seconds $ProjectionWaitSeconds

Write-Host 'Querying analytics...'
$productSales = Invoke-RestMethod -Method Get -Uri "$QueryServiceUrl/api/analytics/products/$productId/sales"
$category = Invoke-RestMethod -Method Get -Uri "$QueryServiceUrl/api/analytics/categories/electronics/revenue"
$customer = Invoke-RestMethod -Method Get -Uri "$QueryServiceUrl/api/analytics/customers/777/lifetime-value"
$sync = Invoke-RestMethod -Method Get -Uri "$QueryServiceUrl/api/analytics/sync-status"
$productCurrent = Invoke-RestMethod -Method Get -Uri "$QueryServiceUrl/api/analytics/products/$productId/current"

Assert-True ([int]$productSales.productId -eq $productId) 'product sales must match created productId'
Assert-True ([int]$productSales.totalQuantitySold -eq 3) 'totalQuantitySold must be 3'
Assert-True ([decimal]$productSales.totalRevenue -eq [decimal]75) 'product totalRevenue must be 75'
Assert-True ([int]$productSales.orderCount -eq 1) 'product orderCount must be 1'

Assert-True ([int]$productCurrent.productId -eq $productId) 'product current must match created productId'
Assert-True ($productCurrent.category -eq 'electronics') 'product current category must be electronics'
Assert-True ([decimal]$productCurrent.currentPrice -eq [decimal]30) 'product current price must be 30'
Assert-True ([int]$productCurrent.stock -eq 197) 'product stock must be 197 after order'

Assert-True ($category.category -eq 'electronics') 'category response must be electronics'
$categoryRevenueDelta = ([decimal]$category.totalRevenue - $baselineCategoryRevenue)
$categoryOrdersDelta = ([int]$category.totalOrders - $baselineCategoryOrders)
Assert-True ($categoryRevenueDelta -eq [decimal]75) 'category totalRevenue delta must be 75'
Assert-True ($categoryOrdersDelta -eq 1) 'category totalOrders delta must be 1'

Assert-True ([int]$customer.customerId -eq 777) 'customerId must be 777'
$customerSpentDelta = ([decimal]$customer.totalSpent - $baselineCustomerSpent)
$customerOrderDelta = ([int]$customer.orderCount - $baselineCustomerOrderCount)
Assert-True ($customerSpentDelta -eq [decimal]75) 'customer totalSpent delta must be 75'
Assert-True ($customerOrderDelta -eq 1) 'customer orderCount delta must be 1'
Assert-True (-not [string]::IsNullOrWhiteSpace($customer.lastOrderDate)) 'customer lastOrderDate must be present'

Assert-True (-not [string]::IsNullOrWhiteSpace($sync.lastProcessedEventTimestamp)) 'sync-status must include lastProcessedEventTimestamp'
Assert-True ($null -ne $sync.lagSeconds) 'sync-status must include lagSeconds'

$result = [ordered]@{
    customerUpsert = $customerUpsert
    product        = $product
    order          = $order
    priceChange    = $priceChange
    productSales   = $productSales
    productCurrent = $productCurrent
    category       = $category
    customer       = $customer
    sync           = $sync
}

Write-Host 'Smoke test passed.'
$result | ConvertTo-Json -Depth 10
